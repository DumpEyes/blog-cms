# Supervision Nagios — Blog CMS

[![Dépôt GitHub](https://img.shields.io/badge/GitHub-DumpEyes%2Fblog--cms-181717?logo=github)](https://github.com/DumpEyes/blog-cms)

> Documentation du volet **supervision Nagios** du projet Blog CMS.
>
> Dépôt du projet : <https://github.com/DumpEyes/blog-cms>

## 1. Présentation

Ce dossier contient l'intégration de **Nagios Core** dans le cluster Kubernetes du projet Blog CMS. L'objectif est de surveiller trois éléments fonctionnels importants :

1. **Disponibilité HTTP du frontend** : vérifier que le site répond.
2. **Readiness de l'API** : vérifier que l'endpoint `/api/ready` répond correctement.
3. **Occupation du stockage des médias** : vérifier l'état du PVC `blog-media` et mesurer l'espace utilisé dans `/app/uploads` depuis un pod backend.

Nagios exécute les contrôles à intervalles réguliers et associe chaque résultat à un état standard : `OK`, `WARNING`, `CRITICAL` ou `UNKNOWN`.

Le périmètre de ce dossier est limité à la supervision. Il ne remplace pas les composants applicatifs du projet.

## 2. Architecture

### 2.1 Vue d'ensemble

```mermaid
flowchart TB
    U[Utilisateur / Navigateur] -->|HTTP| FE[Service blog-frontend]
    FE --> BE[Pods blog-backend]
    BE --> DB[(MongoDB)]
    BE --> MEDIA[(PVC blog-media)]

    subgraph K8S["Cluster Kubernetes — Minikube"]
        subgraph APP["Namespace blog-cms"]
            FE
            BE
            DB
            MEDIA
        end

        subgraph MON["Namespace monitoring"]
            N[Nagios Core]
            H[check_blog_http.sh]
            P[check_blog_media.sh]
            SA[ServiceAccount nagios-monitor]
            N --> H
            N --> P
            N --- SA
        end

        H -->|HTTP GET| FE
        P -->|Kubernetes API : PVC / pods| API[Kubernetes API]
        P -->|kubectl exec : du -sb /app/uploads| BE
        SA -. autorisations RBAC .-> API
    end

    ADMIN[Administrateur] -->|Interface Web via port-forward| N
```

### 2.2 Déroulement des contrôles

```mermaid
flowchart TD
    START[Planification Nagios] --> CHOICE{Contrôle à exécuter}
    CHOICE -->|Disponibilité ou API| HTTP[check_blog_http.sh]
    CHOICE -->|Stockage médias| PVC[check_blog_media.sh]

    HTTP --> CURL[curl vers URL configurée]
    CURL --> HTTPSTATE{Code HTTP}
    HTTPSTATE -->|200 à 399| OK1[OK]
    HTTPSTATE -->|400 à 499| WARN1[WARNING]
    HTTPSTATE -->|Erreur réseau ou autre code| CRIT1[CRITICAL]
    HTTPSTATE -->|Paramètre invalide| UNK1[UNKNOWN]

    PVC --> GETPVC[Lire le PVC via Kubernetes API]
    GETPVC --> BOUND{PVC Bound et capacité lisible ?}
    BOUND -->|Non| CRIT2[CRITICAL ou UNKNOWN]
    BOUND -->|Oui| GETPOD[Identifier un pod app=blog-backend]
    GETPOD --> DU[Mesurer /app/uploads avec du -sb]
    DU --> PERCENT[Calculer le pourcentage utilisé]
    PERCENT --> THRESH{Comparer aux seuils}
    THRESH -->|Moins de 80 %| OK2[OK]
    THRESH -->|De 80 % à moins de 90 %| WARN2[WARNING]
    THRESH -->|90 % ou plus| CRIT3[CRITICAL]
```

## 3. Contrôles configurés

Les définitions sont dans `config/blog-cms.cfg` et les commandes Nagios dans `config/commands.cfg`.

| Service Nagios | Cible | Plugin | Paramètres |
|---|---|---|---|
| Blog CMS - Disponibilite HTTP | `http://blog-frontend.blog-cms.svc.cluster.local/` | `check_blog_http` | Délai maximal : 5 s |
| Blog CMS - API Readiness | `http://blog-frontend.blog-cms.svc.cluster.local/api/ready` | `check_blog_http` | Délai maximal : 5 s |
| Blog CMS - PVC Images | PVC `blog-media`, namespace `blog-cms` | `check_blog_media` | WARNING : 80 %, CRITICAL : 90 % |

Les trois services utilisent `check_interval=1`, `retry_interval=1` et `max_check_attempts=3` dans la configuration fournie. Les intervalles sont exprimés dans les unités configurées par Nagios.

### 3.1 Contrôle HTTP

Le plugin `plugins/check_blog_http.sh` utilise `curl` pour appeler l'URL configurée. Il suit les redirections (`-L`), mesure le temps de réponse et applique un délai de connexion de 3 secondes ainsi qu'un délai maximal paramétrable.

| Résultat | État Nagios | Code de sortie |
|---|---:|---:|
| HTTP 200 à 399 | OK | 0 |
| HTTP 400 à 499 | WARNING | 1 |
| Site inaccessible ou autre code HTTP | CRITICAL | 2 |
| Paramètre de délai invalide | UNKNOWN | 3 |

Le plugin retourne également une donnée de performance `response_time`.

### 3.2 Contrôle API Readiness

Le contrôle interroge `/api/ready` via le DNS interne Kubernetes du service frontend. Un résultat HTTP 200 confirme que l'endpoint de readiness répond. Lors des vérifications fonctionnelles effectuées, l'endpoint a retourné `{"status":"ok","mongodb":"ok"}` : l'API indiquait donc également une connexion MongoDB opérationnelle à ce moment-là.

### 3.3 Contrôle du PVC des médias

Le plugin `plugins/check_blog_media.sh` :

1. récupère le PVC demandé dans le namespace `blog-cms` ;
2. vérifie que le PVC est `Bound` et que sa capacité peut être convertie en octets ;
3. repère un pod backend portant le label `app=blog-backend` ;
4. exécute `du -sb /app/uploads` dans ce pod ;
5. calcule le pourcentage utilisé et compare le résultat aux seuils ;
6. retourne l'état Nagios et les données de performance.

Seuils configurés :

| Occupation | État |
|---|---|
| Inférieure à 80 % | OK |
| De 80 % à moins de 90 % | WARNING |
| 90 % ou plus | CRITICAL |

Le plugin retourne `UNKNOWN` si les seuils fournis sont invalides, si la capacité ne peut pas être interprétée ou si la mesure est impossible. Un PVC introuvable, non `Bound`, ou l'absence de pod backend disponible entraîne un état `CRITICAL`.

La mesure correspond à la taille rapportée par `du -sb` pour `/app/uploads`, comparée à la capacité déclarée du PVC. Elle ne constitue pas une mesure de toutes les couches de stockage du nœud Kubernetes.

## 4. Architecture des fichiers

```text
monitoring/
└── nagios/
    ├── Dockerfile
    ├── config/
    │   ├── blog-cms.cfg
    │   └── commands.cfg
    ├── kubernetes/
    │   ├── deployment.yaml
    │   ├── rbac.yaml
    │   └── service.yaml
    ├── plugins/
    │   ├── check_blog_http.sh
    │   └── check_blog_media.sh
    └── docs/
        └── captures/
            ├── 01-nagios-services-blog-cms-ok.png
            ├── 02-nagios-api-readiness-ok.png
            ├── 03-nagios-http-availability-ok.png
            ├── 04-nagios-pvc-images-ok.png
            ├── 05-nagios-configuration-validation.png
            └── 06-nagios-plugins-et-etats.png
```

| Élément | Responsabilité |
|---|---|
| `Dockerfile` | Ajoute `kubectl`, les plugins et les fichiers de configuration à l'image Nagios |
| `config/blog-cms.cfg` | Déclare les trois services supervisés |
| `config/commands.cfg` | Associe les commandes Nagios aux scripts |
| `plugins/check_blog_http.sh` | Vérifie la disponibilité HTTP |
| `plugins/check_blog_media.sh` | Vérifie le PVC et mesure le répertoire des médias |
| `kubernetes/deployment.yaml` | Déploie une instance Nagios |
| `kubernetes/rbac.yaml` | Crée le namespace, le ServiceAccount, le Role et le RoleBinding |
| `kubernetes/service.yaml` | Expose l'interface web Nagios dans le cluster |
| `docs/captures/` | Conserve les preuves visuelles du fonctionnement |

## 5. Déploiement Kubernetes et sécurité

### 5.1 Ressources Kubernetes

Le manifeste `kubernetes/rbac.yaml` définit :

- le namespace `monitoring` ;
- le ServiceAccount `nagios-monitor` ;
- un Role `nagios-blog-monitor` dans le namespace `blog-cms` ;
- un RoleBinding qui associe ce rôle au ServiceAccount Nagios.

Les permissions accordées au rôle sont limitées aux opérations nécessaires :

| Ressource | Verbes autorisés | Utilisation |
|---|---|---|
| `pods` | `get`, `list` | Repérer le pod backend |
| `persistentvolumeclaims` | `get` | Lire l'état et la capacité du PVC |
| `pods/exec` | `get`, `create` | Exécuter la mesure `du` dans le pod backend |

Le plugin PVC utilise le token et le certificat CA du ServiceAccount montés dans le pod, et communique avec l'API Kubernetes. Il ne dépend pas du kubeconfig personnel de l'administrateur.

### 5.2 Déploiement Nagios

Le Deployment fourni spécifie :

- une réplique ;
- le ServiceAccount `nagios-monitor` ;
- le port HTTP conteneur `80` ;
- l'image `blog-cms-nagios:1.2` ;
- `imagePullPolicy: Never` ;
- une demande de ressources de `100m` CPU et `256Mi` mémoire ;
- une limite de `500m` CPU et `768Mi` mémoire ;
- des probes TCP de readiness et de liveness sur le port 80.

`imagePullPolicy: Never` implique que l'image doit déjà être disponible dans l'environnement de conteneurs utilisé par Minikube avant le démarrage du pod.

### 5.3 Construction de l'image

Le `Dockerfile` part de `jasonrivers/nagios:latest`, installe `ca-certificates` et `curl`, télécharge `kubectl` en version `v1.37.0`, puis copie les plugins et les fichiers de configuration dans l'image.

Exemple de construction depuis la racine du dépôt, si le moteur Docker local est celui utilisé pour construire l'image :

```powershell
docker build -t blog-cms-nagios:1.2 .\monitoring\nagios
```

Avec `imagePullPolicy: Never`, vérifier ensuite que l'image `blog-cms-nagios:1.2` est présente dans l'environnement Minikube avant d'appliquer le Deployment. La méthode de transfert d'image dépend du driver et du runtime Minikube utilisés.

### 5.4 Application des manifestes

Depuis la racine du dépôt, après avoir vérifié que l'image est disponible dans Minikube :

```powershell
minikube kubectl -- apply -f .\monitoring\nagios\kubernetes\rbac.yaml
minikube kubectl -- apply -f .\monitoring\nagios\kubernetes\deployment.yaml
minikube kubectl -- apply -f .\monitoring\nagios\kubernetes\service.yaml
```

Vérifier le déploiement :

```powershell
minikube kubectl -- get pods -n monitoring
minikube kubectl -- get service -n monitoring
minikube kubectl -- get deployment nagios -n monitoring
```

## 6. Accès à l'interface web

Le Service Nagios est de type `ClusterIP`. Pour ouvrir temporairement l'interface depuis Windows, lancer ce port-forward dans un terminal PowerShell et le laisser ouvert :

```powershell
minikube kubectl -- port-forward -n monitoring svc/nagios 8081:80
```

Accéder ensuite à :

<http://localhost:8081/>

Les identifiants dépendent de la configuration de l'image et de l'installation locale. Ne pas publier de mot de passe dans ce dépôt.

## 7. Vérification et validation

### 7.1 Validation de la configuration Nagios

```powershell
minikube kubectl -- exec -n monitoring deployment/nagios -- nagios -v /opt/nagios/etc/nagios.cfg
```

Résultat de validation obtenu pendant les tests du projet : **0 warning et 0 erreur** ; Nagios Core 4.5.12 a signalé que la configuration ne présentait pas de problème sérieux.

### 7.2 Vérification des états enregistrés

Les états des services sont consultables dans :

```text
/opt/nagios/var/status.dat
```

Commande de lecture des services Blog CMS :

```powershell
minikube kubectl -- exec -n monitoring deployment/nagios -- grep -n -A 18 -B 2 "Blog CMS" /opt/nagios/var/status.dat
```

Dans le fichier `status.dat`, `current_state=0` signifie `OK`, `1` signifie `WARNING`, `2` signifie `CRITICAL` et `3` signifie `UNKNOWN`. `has_been_checked=1` indique que le service a déjà été contrôlé.

### 7.3 Tests fonctionnels réalisés

Les vérifications réalisées ont établi les résultats suivants :

| Vérification | Résultat constaté |
|---|---|
| Page frontend via port-forward | HTTP 200 |
| Endpoint `/api/ready` via port-forward | HTTP 200 |
| Réponse readiness | `status=ok`, `mongodb=ok` |
| PVC `blog-media` | `Bound` |
| Capacité déclarée du PVC | 524 288 000 octets (500 MiB) |
| Mesure de `/app/uploads` | 4 096 octets |
| État réel du contrôle PVC | OK, 0,00 % |
| Configuration Nagios | 0 warning, 0 erreur |
| États Nagios des trois services personnalisés | `current_state=0`, `last_hard_state=0` |

Les essais isolés du plugin PVC ont également vérifié :
- le résultat `WARNING` avec un seuil de test abaissé ;
- le résultat `CRITICAL` avec un PVC fictif inexistant ;
- le retour du PVC réel `blog-media` à l'état `OK` après les essais.

**Important :** les tests WARNING et CRITICAL cités ci-dessus sont des tests directs du plugin. Ils ne prouvent pas à eux seuls qu'une transition d'état a été déclenchée dans le moteur Nagios pour le service réel.

### 7.4 États standard Nagios

| État | Code de sortie plugin | Signification |
|---|---:|---|
| OK | 0 | Le contrôle est satisfaisant |
| WARNING | 1 | Une anomalie ou un seuil d'avertissement est atteint |
| CRITICAL | 2 | Le service est indisponible ou le seuil critique est atteint |
| UNKNOWN | 3 | Le plugin ne peut pas déterminer un état fiable |

## 8. Preuves visuelles

Les captures suivantes sont conservées dans `docs/captures/`. Elles constituent les preuves visuelles du travail de supervision.

### 8.1 Vue générale des services Blog CMS

![01 — Services Blog CMS en état OK](docs/captures/01-nagios-services-blog-cms-ok.png)

*Figure 1 — Vue générale des services supervisés dans Nagios.*

### 8.2 Contrôle API Readiness

![02 — API Readiness OK](docs/captures/02-nagios-api-readiness-ok.png)

*Figure 2 — Détail du contrôle de disponibilité de l'endpoint API Readiness.*

### 8.3 Disponibilité HTTP du site

![03 — Disponibilité HTTP OK](docs/captures/03-nagios-http-availability-ok.png)

*Figure 3 — Détail du contrôle HTTP du frontend.*

### 8.4 Contrôle du PVC Images

![04 — PVC Images OK](docs/captures/04-nagios-pvc-images-ok.png)

*Figure 4 — Contrôle du PVC `blog-media` et mesure de l'espace utilisé.*

### 8.5 Validation de la configuration

![05 — Validation de la configuration Nagios](docs/captures/05-nagios-configuration-validation.png)

*Figure 5 — Vérification de la configuration Nagios avec zéro erreur et zéro avertissement.*

### 8.6 Plugins et états enregistrés

![06 — Plugins et états Nagios](docs/captures/06-nagios-plugins-et-etats.png)

*Figure 6 — Présence des plugins et consultation des états des services.*

## 9. Limites et points de vigilance

- **Charge système (`Current Load`)** : un contrôle standard de l'installation Nagios a affiché un état CRITICAL pendant les vérifications. Il est distinct des trois contrôles personnalisés Blog CMS, qui étaient tous OK. Ce point standard n'a pas été modifié dans le cadre du périmètre de supervision.
- **Contrôle HTTP standard de l'image** : un service standard `HTTP` a également affiché un WARNING avec une réponse `401 Unauthorized`. Il est distinct du contrôle personnalisé du frontend.
- **E-mail** : Postfix était présent et en fonctionnement dans le conteneur, mais aucun relais SMTP externe n'était configuré ou vérifié. La livraison effective des notifications par e-mail n'est donc pas validée.
- **Stockage** : le plugin mesure le répertoire `/app/uploads` dans le pod backend et compare cette mesure à la capacité déclarée du PVC. La mesure dépend de la présence du répertoire et de la disponibilité du pod.
- **Image de base** : le Dockerfile utilise `jasonrivers/nagios:latest`. Pour une reproductibilité renforcée, il est préférable de fixer ultérieurement une version ou un digest précis de l'image de base après validation.
- **Accès web** : le service Nagios est `ClusterIP` ; le port-forward est une méthode d'accès local temporaire, pas une exposition publique.

## 10. Dépannage rapide

### Vérifier le pod Nagios

```powershell
minikube kubectl -- get pods -n monitoring
minikube kubectl -- describe deployment nagios -n monitoring
```

### Consulter les journaux

```powershell
minikube kubectl -- logs deployment/nagios -n monitoring
```

### Vérifier les droits du ServiceAccount

```powershell
minikube kubectl -- auth can-i get pods -n blog-cms --as=system:serviceaccount:monitoring:nagios-monitor
minikube kubectl -- auth can-i get persistentvolumeclaims -n blog-cms --as=system:serviceaccount:monitoring:nagios-monitor
minikube kubectl -- auth can-i create pods/exec -n blog-cms --as=system:serviceaccount:monitoring:nagios-monitor
```

### Revalider la configuration Nagios

```powershell
minikube kubectl -- exec -n monitoring deployment/nagios -- nagios -v /opt/nagios/etc/nagios.cfg
```

## 11. Conclusion

L'intégration Nagios fournit une supervision dédiée à trois fonctions essentielles du Blog CMS : disponibilité du frontend, readiness de l'API et occupation du stockage des médias. Les plugins personnalisés s'appuient sur les outils HTTP et l'API Kubernetes ; les permissions du ServiceAccount sont limitées aux opérations nécessaires à ces contrôles.

Lors de la validation documentée, les trois services personnalisés étaient enregistrés à l'état `OK` dans Nagios. Les tests directs du plugin PVC ont également vérifié les réponses `WARNING`, `CRITICAL` et le retour à `OK` du PVC réel. La livraison effective des notifications e-mail reste à configurer ou à valider avec un relais SMTP.

---

**Projet :** Blog CMS
**Composant documenté :** Supervision Nagios
**Dépôt GitHub :** <https://github.com/DumpEyes/blog-cms>
**Répertoire :** `monitoring/nagios/`
