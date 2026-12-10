# Blog CMS — DevOps II

Application de publication d’articles : l’auteur rédige, l’éditeur valide et publie, et l’administrateur gère les articles, les médias et les rôles.

## Prérequis

- Docker Desktop démarré en mode conteneurs Linux.
- Node.js 24 et npm.
- PowerShell, ouvert dans le dossier `blog-cms`.

Les étapes suivantes servent au premier lancement. Si les conteneurs existent déjà, utiliser la partie « Arrêter et redémarrer ».

## 1. Préparer la configuration

Si `backend/.env` existe déjà, le conserver. Sinon, copier le fichier d’exemple :

```powershell
Copy-Item ./backend/.env.example ./backend/.env
```

Pour ce nouveau fichier, générer un secret :

```powershell
node -p "require('crypto').randomBytes(32).toString('hex')"
```

Ouvrir `backend/.env`, coller la valeur générée après `JWT_SECRET=` et enregistrer. Garder les autres valeurs du fichier d’exemple : les paramètres Docker seront indiqués dans la commande de lancement.

## 2. Construire les images et préparer Docker

```powershell
docker build -t blog-cms-backend:1.0 ./backend
docker build -t blog-cms-frontend:1.0 ./frontend

docker network create blog-net
docker volume create blog-mongo-data
docker volume create blog-media-data
```

## 3. Lancer les conteneurs

Commencer par MongoDB :

```powershell
docker run -d --name blog-mongo --network blog-net -v blog-mongo-data:/data/db mongo:8.0
```

Attendre quelques secondes, puis vérifier que MongoDB répond :

```powershell
docker exec blog-mongo mongosh --quiet --eval "db.adminCommand({ping:1})"
```

Le résultat doit contenir `ok: 1`. Si MongoDB démarre encore, attendre puis répéter cette vérification.

Lancer ensuite le backend avec le volume des images :

```powershell
docker run -d --name blog-backend `
  --network blog-net `
  --env-file ./backend/.env `
  -e MONGO_URI=mongodb://blog-mongo:27017/blog `
  -e UPLOAD_DIR=/app/uploads `
  -p 127.0.0.1:5000:5000 `
  -v blog-media-data:/app/uploads `
  blog-cms-backend:1.0
```

Lancer le frontend :

```powershell
docker run -d --name blog-frontend --network blog-net -p 127.0.0.1:8080:80 blog-cms-frontend:1.0
```

## 4. Ajouter les comptes et ouvrir le site

```powershell
docker exec blog-backend node src/seed.js
```

Cette commande ajoute les comptes et articles de démonstration manquants et conserve les données déjà présentes.

- Site : http://localhost:8080
- Vérification de la connexion à MongoDB : http://localhost:8080/api/ready
- Réponse attendue : `{"status":"ok","mongodb":"ok"}`.

| Rôle | Courriel | Mot de passe de démonstration |
| --- | --- | --- |
| Auteur | auteur@demo.test | Auteur2026! |
| Éditeur | editeur@demo.test | Editeur2026! |
| Administrateur | admin@demo.test | Admin2026! |

## 5. Exécuter les tests

Depuis le dossier `blog-cms`, avec Docker Desktop démarré :

```powershell
cd backend
npm ci
npm test
cd ..
```

Les tests lancent leur propre conteneur MongoDB temporaire.

## 6. Arrêter et redémarrer

Pour arrêter le projet :

```powershell
docker stop blog-frontend blog-backend blog-mongo
```

Pour le redémarrer, lancer MongoDB :

```powershell
docker start blog-mongo
```

Attendre quelques secondes et vérifier MongoDB avec la commande de l’étape 3. Quand elle répond, lancer les deux autres conteneurs :

```powershell
docker start blog-backend blog-frontend
```

Les données MongoDB sont dans `blog-mongo-data` et les images dans `blog-media-data`. L’arrêt des conteneurs conserve ces volumes.

En cas de problème de démarrage du backend, consulter ses messages avec `docker logs blog-backend`.
