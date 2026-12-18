# Déploiement Kubernetes et pipeline Jenkins

Cette partie déploie le Blog CMS sur un cluster Kubernetes local (Minikube), avec des volumes persistants (PVC), et automatise la construction, les tests et le déploiement avec Jenkins.

Les commandes sont écrites pour PowerShell, depuis le dossier `blog-cms`.

## Architecture

| Composant | Objet Kubernetes | Stockage | Accès |
|---|---|---|---|
| MongoDB | Deployment `blog-mongo` | PVC `mongo-data` (1 Gi) monté sur `/data/db` | Service `blog-mongo:27017` |
| API Express | Deployment `blog-backend` | PVC `blog-media` (500 Mi) monté sur `/app/uploads` | Service `blog-backend:5000` |
| Site React + nginx | Deployment `blog-frontend` + ConfigMap `frontend-nginx` | aucun | Service NodePort `blog-frontend` (port 30080) |

Tout est placé dans le namespace `blog-cms`. La clé `JWT_SECRET` est rangée dans le Secret `blog-backend-secret`, créé à la main et jamais versionné.

| Fichier | Contenu |
|---|---|
| `k8s/00-namespace.yaml` | Namespace `blog-cms` |
| `k8s/01-mongo.yaml` | PVC, Deployment et Service de MongoDB |
| `k8s/02-backend.yaml` | PVC des images, Deployment et Service du backend |
| `k8s/03-frontend.yaml` | ConfigMap nginx, Deployment et Service NodePort du frontend |
| `ci/jenkins/Dockerfile` | Image Jenkins avec le client Docker et kubectl |
| `Jenkinsfile` | Pipeline : Checkout, Build, Test, Deploy, Verify |

La ConfigMap remplace `frontend/nginx.conf` dans le cluster : ce fichier utilise le DNS de Docker (`127.0.0.11`), qui n'existe pas dans Kubernetes. Le lancement avec Docker décrit dans `README.md` n'est pas modifié.

## Prérequis

- Docker Desktop démarré, avec au moins 5 Go de mémoire. Sur un PC de 8 Go, créer `%USERPROFILE%\.wslconfig` :

  ```
  [wsl2]
  memory=5GB
  swap=4GB
  ```

  puis exécuter `wsl --shutdown` et relancer Docker Desktop.
- Minikube (`winget install Kubernetes.minikube`) et kubectl.
- Node.js 24, seulement pour lancer les tests sur le poste. Si PowerShell bloque `npm`, utiliser `npm.cmd`.

## 1. Démarrer le cluster

```powershell
minikube start --driver=docker --cpus=2 --memory=3000
kubectl get nodes
```

Le nœud `minikube` doit être `Ready`.

## 2. Premier déploiement (à faire une seule fois)

Construire les images et les charger dans Minikube :

```powershell
docker build -t blog-cms-backend:1.0 ./backend
docker build -t blog-cms-frontend:1.0 ./frontend
minikube image load blog-cms-backend:1.0
minikube image load blog-cms-frontend:1.0
```

Créer le namespace, MongoDB et le Secret :

```powershell
kubectl apply -f k8s/00-namespace.yaml
kubectl apply -f k8s/01-mongo.yaml
$jwt = node -p "require('crypto').randomBytes(32).toString('hex')"
kubectl -n blog-cms create secret generic blog-backend-secret --from-literal=JWT_SECRET=$jwt
```

Déployer le backend et le frontend, puis ajouter les comptes de démonstration :

```powershell
kubectl apply -f k8s/02-backend.yaml
kubectl apply -f k8s/03-frontend.yaml
kubectl get pods -n blog-cms
kubectl -n blog-cms exec deploy/blog-backend -- node src/seed.js
```

Les trois Pods doivent être `1/1 Running`. Les déploiements suivants sont faits par Jenkins (partie 5).

## 3. Ouvrir le site

Dans une deuxième fenêtre PowerShell, à laisser ouverte :

```powershell
minikube service blog-frontend -n blog-cms --url
```

Ouvrir l'adresse affichée. `/api/ready` doit répondre `{"status":"ok","mongodb":"ok"}`. Les comptes de démonstration sont ceux du `README.md`.

## 4. Démonstration de la persistance des images

1. Se connecter, ouvrir **Médias** et téléverser une image.
2. Vérifier le fichier dans le volume et noter le nom du Pod :

   ```powershell
   kubectl -n blog-cms exec deploy/blog-backend -- ls -l /app/uploads
   kubectl get pods -n blog-cms -l app=blog-backend
   ```

3. Supprimer le Pod et regarder Kubernetes le recréer (Ctrl+C pour arrêter le suivi) :

   ```powershell
   kubectl delete pod -n blog-cms -l app=blog-backend
   kubectl get pods -n blog-cms -l app=blog-backend -w
   ```

4. Vérifier que le nouveau Pod retrouve le fichier, puis recharger l'image dans le navigateur :

   ```powershell
   kubectl -n blog-cms exec deploy/blog-backend -- ls -l /app/uploads
   ```

Le fichier est conservé parce que `/app/uploads` est le PVC `blog-media`, qui existe en dehors du Pod.

## 5. Pipeline Jenkins

### Installer Jenkins

```powershell
docker build -t jenkins-blog ci/jenkins
docker run -d --name jenkins-blog -u root -p 8081:8080 `
  -v jenkins-blog-data:/var/jenkins_home `
  -v /var/run/docker.sock:/var/run/docker.sock `
  jenkins-blog
docker exec jenkins-blog cat /var/jenkins_home/secrets/initialAdminPassword
```

Ouvrir `http://localhost:8081`, coller le mot de passe, installer les plugins suggérés et créer un compte administrateur.

Monter `docker.sock` et lancer Jenkins en root est un raccourci de TP, à ne pas reproduire en production.

### Relier Jenkins à Minikube

```powershell
docker network connect minikube jenkins-blog
minikube ip
kubectl config view --flatten --minify | Out-File -Encoding ascii kubeconfig-jenkins
docker exec jenkins-blog mkdir -p /var/jenkins_home/.kube
docker cp kubeconfig-jenkins jenkins-blog:/var/jenkins_home/.kube/config
Remove-Item kubeconfig-jenkins
docker exec jenkins-blog kubectl --kubeconfig /var/jenkins_home/.kube/config config set-cluster minikube --server=https://192.168.49.2:8443
```

Remplacer `192.168.49.2` par l'adresse donnée par `minikube ip`. Le fichier `kubeconfig-jenkins` donne un accès complet au cluster : il est supprimé aussitôt et ne doit jamais être commité.

Vérification :

```powershell
docker exec jenkins-blog kubectl --kubeconfig /var/jenkins_home/.kube/config get pods -n blog-cms
```

### Créer le job

1. **Nouveau Item** → `blog-cms-pipeline` → **Pipeline**.
2. **Triggers** : **Poll SCM** avec `H/2 * * * *`.
3. **Pipeline** : `Pipeline script from SCM`, SCM `Git`, URL `https://github.com/DumpEyes/blog-cms.git`, branche `*/main`, Script Path `Jenkinsfile`.

### Étapes du pipeline

| Étape | Action |
|---|---|
| Checkout | Récupère le code depuis GitHub |
| Build | Construit `blog-cms-backend:bN` et `blog-cms-frontend:bN` (N = numéro du build) |
| Test | Lance un MongoDB temporaire sur un réseau Docker privé, puis `npm test` dans un conteneur Node avec `MONGO_TEST_URI` ; supprime le MongoDB et le réseau à la fin |
| Deploy | Importe les images dans Minikube, applique `k8s/` avec l'étiquette `bN`, attend `rollout status` |
| Verify | Interroge `/api/ready` depuis le Pod déployé |

Sans la variable `MONGO_TEST_URI`, les tests lancent leur propre MongoDB comme avant (partie 5 du `README.md`).

## 6. Après un redémarrage du PC

1. Démarrer Docker Desktop.
2. `minikube start` : le cluster revient avec ses données et ses PVC.
3. `docker start jenkins-blog`.
4. Patienter une à deux minutes : le backend et le frontend redémarrent jusqu'à ce que MongoDB et le DNS du cluster soient prêts.

```powershell
kubectl get pods -n blog-cms -w
```

## 7. Informations pour la supervision (Nagios)

| Élément à surveiller | Où |
|---|---|
| Disponibilité du site | Adresse donnée par `minikube service blog-frontend -n blog-cms --url` ; `/api/ready` répond 200 quand l'API et MongoDB vont bien, 503 sinon |
| Espace du volume des images | PVC `blog-media`, monté sur `/app/uploads` dans le Pod `blog-backend` : `kubectl -n blog-cms exec deploy/blog-backend -- df -h /app/uploads` |
| Déploiements | `kubectl get deploy -n blog-cms` (`READY` doit valoir `1/1`) |

## Dépannage

| Symptôme | Commande |
|---|---|
| Un Pod n'est pas `1/1` | `kubectl describe pod -n blog-cms <nom>` (section Events) |
| Un Pod redémarre en boucle | `kubectl logs -n blog-cms deploy/blog-backend --previous` |
| `kubectl` ne joint pas le cluster | `minikube status`, puis `minikube start` |
| Une étape Jenkins est rouge | Ouvrir le build → **Console Output** |
