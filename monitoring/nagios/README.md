# Supervision Nagios â€” Blog CMS

[![DÃ©pÃ´t GitHub](https://img.shields.io/badge/GitHub-DumpEyes%2Fblog--cms-181717?logo=github)](https://github.com/DumpEyes/blog-cms)

> Documentation du volet **supervision Nagios** du projet Blog CMS.
>
> DÃ©pÃ´t du projet : <https://github.com/DumpEyes/blog-cms>

## 1. PrÃ©sentation

Ce dossier contient l'intÃ©gration de **Nagios Core** dans le cluster Kubernetes du projet Blog CMS. L'objectif est de surveiller trois Ã©lÃ©ments fonctionnels importants :

1. **DisponibilitÃ© HTTP du frontend** : vÃ©rifier que le site rÃ©pond.
2. **Readiness de l'API** : vÃ©rifier que l'endpoint `/api/ready` rÃ©pond correctement.
3. **Occupation du stockage des mÃ©dias** : vÃ©rifier l'Ã©tat du PVC `blog-media` et mesurer l'espace utilisÃ© dans `/app/uploads` depuis un pod backend.

Nagios exÃ©cute les contrÃ´les Ã  intervalles rÃ©guliers et associe chaque rÃ©sultat Ã  un Ã©tat standard : `OK`, `WARNING`, `CRITICAL` ou `UNKNOWN`.

Le pÃ©rimÃ¨tre de ce dossier est limitÃ© Ã  la supervision. Il ne remplace pas les composants applicatifs du projet.

## 2. Architecture

### 2.1 Vue d'ensemble

```mermaid
flowchart TB
    U[Utilisateur / Navigateur] -->|HTTP| FE[Service blog-frontend]
    FE --> BE[Pods blog-backend]
    BE --> DB[(MongoDB)]
    BE --> MEDIA[(PVC blog-media)]

    subgraph K8S["Cluster Kubernetes â€” Minikube"]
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

### 2.2 DÃ©roulement des contrÃ´les

```mermaid
flowchart TD
    START[Planification Nagios] --> CHOICE{ContrÃ´le Ã  exÃ©cuter}
    CHOICE -->|DisponibilitÃ© ou API| HTTP[check_blog_http.sh]
    CHOICE -->|Stockage mÃ©dias| PVC[check_blog_media.sh]

    HTTP --> CURL[curl vers URL configurÃ©e]
    CURL --> HTTPSTATE{Code HTTP}
    HTTPSTATE -->|200 Ã  399| OK1[OK]
    HTTPSTATE -->|400 Ã  499| WARN1[WARNING]
    HTTPSTATE -->|Erreur rÃ©seau ou autre code| CRIT1[CRITICAL]
    HTTPSTATE -->|ParamÃ¨tre invalide| UNK1[UNKNOWN]

    PVC --> GETPVC[Lire le PVC via Kubernetes API]
    GETPVC --> BOUND{PVC Bound et capacitÃ© lisible ?}
    BOUND -->|Non| CRIT2[CRITICAL ou UNKNOWN]
    BOUND -->|Oui| GETPOD[Identifier un pod app=blog-backend]
    GETPOD --> DU[Mesurer /app/uploads avec du -sb]
    DU --> PERCENT[Calculer le pourcentage utilisÃ©]
    PERCENT --> THRESH{Comparer aux seuils}
    THRESH -->|Moins de 80 %| OK2[OK]
    THRESH -->|De 80 % Ã  moins de 90 %| WARN2[WARNING]
    THRESH -->|90 % ou plus| CRIT3[CRITICAL]
```

## 3. ContrÃ´les configurÃ©s

Les dÃ©finitions sont dans `config/blog-cms.cfg` et les commandes Nagios dans `config/commands.cfg`.

| Service Nagios | Cible | Plugin | ParamÃ¨tres |
|---|---|---|---|
| Blog CMS - Disponibilite HTTP | `http://blog-frontend.blog-cms.svc.cluster.local/` | `check_blog_http` | DÃ©lai maximal : 5 s |
| Blog CMS - API Readiness | `http://blog-frontend.blog-cms.svc.cluster.local/api/ready` | `check_blog_http` | DÃ©lai maximal : 5 s |
| Blog CMS - PVC Images | PVC `blog-media`, namespace `blog-cms` | `check_blog_media` | WARNING : 80 %, CRITICAL : 90 % |

Les trois services utilisent `check_interval=1`, `retry_interval=1` et `max_check_attempts=3` dans la configuration fournie. Les intervalles sont exprimÃ©s dans les unitÃ©s configurÃ©es par Nagios.

### 3.1 ContrÃ´le HTTP

Le plugin `plugins/check_blog_http.sh` utilise `curl` pour appeler l'URL configurÃ©e. Il suit les redirections (`-L`), mesure le temps de rÃ©ponse et applique un dÃ©lai de connexion de 3 secondes ainsi qu'un dÃ©lai maximal paramÃ©trable.

| RÃ©sultat | Ã‰tat Nagios | Code de sortie |
|---|---:|---:|
| HTTP 200 Ã  399 | OK | 0 |
| HTTP 400 Ã  499 | WARNING | 1 |
| Site inaccessible ou autre code HTTP | CRITICAL | 2 |
| ParamÃ¨tre de dÃ©lai invalide | UNKNOWN | 3 |

Le plugin retourne Ã©galement une donnÃ©e de performance `response_time`.

### 3.2 ContrÃ´le API Readiness

Le contrÃ´le interroge `/api/ready` via le DNS interne Kubernetes du service frontend. Un rÃ©sultat HTTP 200 confirme que l'endpoint de readiness rÃ©pond. Lors des vÃ©rifications fonctionnelles effectuÃ©es, l'endpoint a retournÃ© `{"status":"ok","mongodb":"ok"}` : l'API indiquait donc Ã©galement une connexion MongoDB opÃ©rationnelle Ã  ce moment-lÃ .

### 3.3 ContrÃ´le du PVC des mÃ©dias

Le plugin `plugins/check_blog_media.sh` :

1. rÃ©cupÃ¨re le PVC demandÃ© dans le namespace `blog-cms` ;
2. vÃ©rifie que le PVC est `Bound` et que sa capacitÃ© peut Ãªtre convertie en octets ;
3. repÃ¨re un pod backend portant le label `app=blog-backend` ;
4. exÃ©cute `du -sb /app/uploads` dans ce pod ;
5. calcule le pourcentage utilisÃ© et compare le rÃ©sultat aux seuils ;
6. retourne l'Ã©tat Nagios et les donnÃ©es de performance.

Seuils configurÃ©s :

| Occupation | Ã‰tat |
|---|---|
| InfÃ©rieure Ã  80 % | OK |
| De 80 % Ã  moins de 90 % | WARNING |
| 90 % ou plus | CRITICAL |

Le plugin retourne `UNKNOWN` si les seuils fournis sont invalides, si la capacitÃ© ne peut pas Ãªtre interprÃ©tÃ©e ou si la mesure est impossible. Un PVC introuvable, non `Bound`, ou l'absence de pod backend disponible entraÃ®ne un Ã©tat `CRITICAL`.

La mesure correspond Ã  la taille rapportÃ©e par `du -sb` pour `/app/uploads`, comparÃ©e Ã  la capacitÃ© dÃ©clarÃ©e du PVC. Elle ne constitue pas une mesure de toutes les couches de stockage du nÅ“ud Kubernetes.

## 4. Architecture des fichiers

```text
monitoring/
â””â”€â”€ nagios/
    â”œâ”€â”€ Dockerfile
    â”œâ”€â”€ config/
    â”‚   â”œâ”€â”€ blog-cms.cfg
    â”‚   â””â”€â”€ commands.cfg
    â”œâ”€â”€ kubernetes/
    â”‚   â”œâ”€â”€ deployment.yaml
    â”‚   â”œâ”€â”€ rbac.yaml
    â”‚   â””â”€â”€ service.yaml
    â”œâ”€â”€ plugins/
    â”‚   â”œâ”€â”€ check_blog_http.sh
    â”‚   â””â”€â”€ check_blog_media.sh
    â””â”€â”€ docs/
        â””â”€â”€ captures/
            â”œâ”€â”€ 01-nagios-services-blog-cms-ok.png
            â”œâ”€â”€ 02-nagios-api-readiness-ok.png
            â”œâ”€â”€ 03-nagios-http-availability-ok.png
            â”œâ”€â”€ 04-nagios-pvc-images-ok.png
            â”œâ”€â”€ 05-nagios-configuration-validation.png
            â””â”€â”€ 06-nagios-plugins-et-etats.png
```

| Ã‰lÃ©ment | ResponsabilitÃ© |
|---|---|
| `Dockerfile` | Ajoute `kubectl`, les plugins et les fichiers de configuration Ã  l'image Nagios |
| `config/blog-cms.cfg` | DÃ©clare les trois services supervisÃ©s |
| `config/commands.cfg` | Associe les commandes Nagios aux scripts |
| `plugins/check_blog_http.sh` | VÃ©rifie la disponibilitÃ© HTTP |
| `plugins/check_blog_media.sh` | VÃ©rifie le PVC et mesure le rÃ©pertoire des mÃ©dias |
| `kubernetes/deployment.yaml` | DÃ©ploie une instance Nagios |
| `kubernetes/rbac.yaml` | CrÃ©e le namespace, le ServiceAccount, le Role et le RoleBinding |
| `kubernetes/service.yaml` | Expose l'interface web Nagios dans le cluster |
| `docs/captures/` | Conserve les preuves visuelles du fonctionnement |

## 5. DÃ©ploiement Kubernetes et sÃ©curitÃ©

### 5.1 Ressources Kubernetes

Le manifeste `kubernetes/rbac.yaml` dÃ©finit :

- le namespace `monitoring` ;
- le ServiceAccount `nagios-monitor` ;
- un Role `nagios-blog-monitor` dans le namespace `blog-cms` ;
- un RoleBinding qui associe ce rÃ´le au ServiceAccount Nagios.

Les permissions accordÃ©es au rÃ´le sont limitÃ©es aux opÃ©rations nÃ©cessaires :

| Ressource | Verbes autorisÃ©s | Utilisation |
|---|---|---|
| `pods` | `get`, `list` | RepÃ©rer le pod backend |
| `persistentvolumeclaims` | `get` | Lire l'Ã©tat et la capacitÃ© du PVC |
| `pods/exec` | `get`, `create` | ExÃ©cuter la mesure `du` dans le pod backend |

Le plugin PVC utilise le token et le certificat CA du ServiceAccount montÃ©s dans le pod, et communique avec l'API Kubernetes. Il ne dÃ©pend pas du kubeconfig personnel de l'administrateur.

### 5.2 DÃ©ploiement Nagios

Le Deployment fourni spÃ©cifie :

- une rÃ©plique ;
- le ServiceAccount `nagios-monitor` ;
- le port HTTP conteneur `80` ;
- l'image `blog-cms-nagios:1.2` ;
- `imagePullPolicy: Never` ;
- une demande de ressources de `100m` CPU et `256Mi` mÃ©moire ;
- une limite de `500m` CPU et `768Mi` mÃ©moire ;
- des probes TCP de readiness et de liveness sur le port 80.

`imagePullPolicy: Never` implique que l'image doit dÃ©jÃ  Ãªtre disponible dans l'environnement de conteneurs utilisÃ© par Minikube avant le dÃ©marrage du pod.

### 5.3 Construction de l'image

Le `Dockerfile` part de `jasonrivers/nagios:latest`, installe `ca-certificates` et `curl`, tÃ©lÃ©charge `kubectl` en version `v1.37.0`, puis copie les plugins et les fichiers de configuration dans l'image.

Exemple de construction depuis la racine du dÃ©pÃ´t, si le moteur Docker local est celui utilisÃ© pour construire l'image :

```powershell
docker build -t blog-cms-nagios:1.2 .\monitoring\nagios
```

Avec `imagePullPolicy: Never`, vÃ©rifier ensuite que l'image `blog-cms-nagios:1.2` est prÃ©sente dans l'environnement Minikube avant d'appliquer le Deployment. La mÃ©thode de transfert d'image dÃ©pend du driver et du runtime Minikube utilisÃ©s.

### 5.4 Application des manifestes

Depuis la racine du dÃ©pÃ´t, aprÃ¨s avoir vÃ©rifiÃ© que l'image est disponible dans Minikube :

```powershell
minikube kubectl -- apply -f .\monitoring\nagios\kubernetes\rbac.yaml
minikube kubectl -- apply -f .\monitoring\nagios\kubernetes\deployment.yaml
minikube kubectl -- apply -f .\monitoring\nagios\kubernetes\service.yaml
```

VÃ©rifier le dÃ©ploiement :

```powershell
minikube kubectl -- get pods -n monitoring
minikube kubectl -- get service -n monitoring
minikube kubectl -- get deployment nagios -n monitoring
```

## 6. AccÃ¨s Ã  l'interface web

Le Service Nagios est de type `ClusterIP`. Pour ouvrir temporairement l'interface depuis Windows, lancer ce port-forward dans un terminal PowerShell et le laisser ouvert :

```powershell
minikube kubectl -- port-forward -n monitoring svc/nagios 8081:80
```

AccÃ©der ensuite Ã  :

<http://localhost:8081/>

Les identifiants dÃ©pendent de la configuration de l'image et de l'installation locale. Ne pas publier de mot de passe dans ce dÃ©pÃ´t.

## 7. VÃ©rification et validation

### 7.1 Validation de la configuration Nagios

```powershell
minikube kubectl -- exec -n monitoring deployment/nagios -- nagios -v /opt/nagios/etc/nagios.cfg
```

RÃ©sultat de validation obtenu pendant les tests du projet : **0 warning et 0 erreur** ; Nagios Core 4.5.12 a signalÃ© que la configuration ne prÃ©sentait pas de problÃ¨me sÃ©rieux.

### 7.2 VÃ©rification des Ã©tats enregistrÃ©s

Les Ã©tats des services sont consultables dans :

```text
/opt/nagios/var/status.dat
```

Commande de lecture des services Blog CMS :

```powershell
minikube kubectl -- exec -n monitoring deployment/nagios -- grep -n -A 18 -B 2 "Blog CMS" /opt/nagios/var/status.dat
```

Dans le fichier `status.dat`, `current_state=0` signifie `OK`, `1` signifie `WARNING`, `2` signifie `CRITICAL` et `3` signifie `UNKNOWN`. `has_been_checked=1` indique que le service a dÃ©jÃ  Ã©tÃ© contrÃ´lÃ©.

### 7.3 Tests fonctionnels rÃ©alisÃ©s

Les vÃ©rifications rÃ©alisÃ©es ont Ã©tabli les rÃ©sultats suivants :

| VÃ©rification | RÃ©sultat constatÃ© |
|---|---|
| Page frontend via port-forward | HTTP 200 |
| Endpoint `/api/ready` via port-forward | HTTP 200 |
| RÃ©ponse readiness | `status=ok`, `mongodb=ok` |
| PVC `blog-media` | `Bound` |
| CapacitÃ© dÃ©clarÃ©e du PVC | 524 288 000 octets (500 MiB) |
| Mesure de `/app/uploads` | 4 096 octets |
| Ã‰tat rÃ©el du contrÃ´le PVC | OK, 0,00 % |
| Configuration Nagios | 0 warning, 0 erreur |
| Ã‰tats Nagios des trois services personnalisÃ©s | `current_state=0`, `last_hard_state=0` |

Les essais isolÃ©s du plugin PVC ont Ã©galement vÃ©rifiÃ© :
- le rÃ©sultat `WARNING` avec un seuil de test abaissÃ© ;
- le rÃ©sultat `CRITICAL` avec un PVC fictif inexistant ;
- le retour du PVC rÃ©el `blog-media` Ã  l'Ã©tat `OK` aprÃ¨s les essais.

**Important :** les tests WARNING et CRITICAL citÃ©s ci-dessus sont des tests directs du plugin. Ils ne prouvent pas Ã  eux seuls qu'une transition d'Ã©tat a Ã©tÃ© dÃ©clenchÃ©e dans le moteur Nagios pour le service rÃ©el.

### 7.4 Ã‰tats standard Nagios

| Ã‰tat | Code de sortie plugin | Signification |
|---|---:|---|
| OK | 0 | Le contrÃ´le est satisfaisant |
| WARNING | 1 | Une anomalie ou un seuil d'avertissement est atteint |
| CRITICAL | 2 | Le service est indisponible ou le seuil critique est atteint |
| UNKNOWN | 3 | Le plugin ne peut pas dÃ©terminer un Ã©tat fiable |

## 8. Preuves visuelles

Les captures suivantes sont conservÃ©es dans `docs/captures/`. Elles constituent les preuves visuelles du travail de supervision.

### 8.1 Vue gÃ©nÃ©rale des services Blog CMS

![01 â€” Services Blog CMS en Ã©tat OK](docs/captures/01-nagios-services-blog-cms-ok.png)

*Figure 1 â€” Vue gÃ©nÃ©rale des services supervisÃ©s dans Nagios.*

### 8.2 ContrÃ´le API Readiness

![02 â€” API Readiness OK](docs/captures/02-nagios-api-readiness-ok.png)

*Figure 2 â€” DÃ©tail du contrÃ´le de disponibilitÃ© de l'endpoint API Readiness.*

### 8.3 DisponibilitÃ© HTTP du site

![03 â€” DisponibilitÃ© HTTP OK](docs/captures/03-nagios-http-availability-ok.png)

*Figure 3 â€” DÃ©tail du contrÃ´le HTTP du frontend.*

### 8.4 ContrÃ´le du PVC Images

![04 â€” PVC Images OK](docs/captures/04-nagios-pvc-images-ok.png)

*Figure 4 â€” ContrÃ´le du PVC `blog-media` et mesure de l'espace utilisÃ©.*

### 8.5 Validation de la configuration

![05 â€” Validation de la configuration Nagios](docs/captures/05-nagios-configuration-validation.png)

*Figure 5 â€” VÃ©rification de la configuration Nagios avec zÃ©ro erreur et zÃ©ro avertissement.*

### 8.6 Plugins et Ã©tats enregistrÃ©s

![06 â€” Plugins et Ã©tats Nagios](docs/captures/06-nagios-plugins-et-etats.png)

*Figure 6 â€” PrÃ©sence des plugins et consultation des Ã©tats des services.*

## 9. Limites et points de vigilance

- **Charge systÃ¨me (`Current Load`)** : un contrÃ´le standard de l'installation Nagios a affichÃ© un Ã©tat CRITICAL pendant les vÃ©rifications. Il est distinct des trois contrÃ´les personnalisÃ©s Blog CMS, qui Ã©taient tous OK. Ce point standard n'a pas Ã©tÃ© modifiÃ© dans le cadre du pÃ©rimÃ¨tre de supervision.
- **ContrÃ´le HTTP standard de l'image** : un service standard `HTTP` a Ã©galement affichÃ© un WARNING avec une rÃ©ponse `401 Unauthorized`. Il est distinct du contrÃ´le personnalisÃ© du frontend.
- **E-mail** : Postfix Ã©tait prÃ©sent et en fonctionnement dans le conteneur, mais aucun relais SMTP externe n'Ã©tait configurÃ© ou vÃ©rifiÃ©. La livraison effective des notifications par e-mail n'est donc pas validÃ©e.
- **Stockage** : le plugin mesure le rÃ©pertoire `/app/uploads` dans le pod backend et compare cette mesure Ã  la capacitÃ© dÃ©clarÃ©e du PVC. La mesure dÃ©pend de la prÃ©sence du rÃ©pertoire et de la disponibilitÃ© du pod.
- **Image de base** : le Dockerfile utilise `jasonrivers/nagios:latest`. Pour une reproductibilitÃ© renforcÃ©e, il est prÃ©fÃ©rable de fixer ultÃ©rieurement une version ou un digest prÃ©cis de l'image de base aprÃ¨s validation.
- **AccÃ¨s web** : le service Nagios est `ClusterIP` ; le port-forward est une mÃ©thode d'accÃ¨s local temporaire, pas une exposition publique.

## 10. DÃ©pannage rapide

### VÃ©rifier le pod Nagios

```powershell
minikube kubectl -- get pods -n monitoring
minikube kubectl -- describe deployment nagios -n monitoring
```

### Consulter les journaux

```powershell
minikube kubectl -- logs deployment/nagios -n monitoring
```

### VÃ©rifier les droits du ServiceAccount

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

L'intÃ©gration Nagios fournit une supervision dÃ©diÃ©e Ã  trois fonctions essentielles du Blog CMS : disponibilitÃ© du frontend, readiness de l'API et occupation du stockage des mÃ©dias. Les plugins personnalisÃ©s s'appuient sur les outils HTTP et l'API Kubernetes ; les permissions du ServiceAccount sont limitÃ©es aux opÃ©rations nÃ©cessaires Ã  ces contrÃ´les.

Lors de la validation documentÃ©e, les trois services personnalisÃ©s Ã©taient enregistrÃ©s Ã  l'Ã©tat `OK` dans Nagios. Les tests directs du plugin PVC ont Ã©galement vÃ©rifiÃ© les rÃ©ponses `WARNING`, `CRITICAL` et le retour Ã  `OK` du PVC rÃ©el. La livraison effective des notifications e-mail reste Ã  configurer ou Ã  valider avec un relais SMTP.

---

**Projet :** Blog CMS
**Composant documentÃ© :** Supervision Nagios
**DÃ©pÃ´t GitHub :** <https://github.com/DumpEyes/blog-cms>
**RÃ©pertoire :** `monitoring/nagios/`
