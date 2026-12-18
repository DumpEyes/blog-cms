// Pipeline CI/CD du Blog CMS : construire, tester, déployer sur Minikube
pipeline {
  agent any

  options {
    disableConcurrentBuilds()          // un seul build à la fois (machine limitée)
    timeout(time: 30, unit: 'MINUTES')
  }

  environment {
    TAG        = "b${BUILD_NUMBER}"                     // étiquette unique des images
    KUBECONFIG = '/var/jenkins_home/.kube/config'       // accès au cluster Minikube
    CI_NET     = "blog-ci-${BUILD_NUMBER}"              // réseau Docker temporaire des tests
    CI_MONGO   = "blog-ci-mongo-${BUILD_NUMBER}"        // MongoDB temporaire des tests
  }

  stages {
    stage('Checkout') {
      steps {
        checkout scm
      }
    }

    stage('Build') {
      steps {
        sh 'docker build -t blog-cms-backend:$TAG ./backend'
        sh 'docker build -t blog-cms-frontend:$TAG ./frontend'
      }
    }

    stage('Test') {
      steps {
        // 1. un MongoDB jetable, sur un réseau privé au build
        sh 'docker network create $CI_NET'
        sh 'docker run -d --name $CI_MONGO --network $CI_NET mongo:8.0'
        // 2. les tests du backend dans un conteneur Node, sur le même réseau
        //    --volumes-from : ce conteneur voit le dossier de travail de Jenkins
        sh '''
          docker run --rm --network $CI_NET \
            --volumes-from jenkins-blog \
            -w "$WORKSPACE/backend" \
            -e MONGO_TEST_URI=mongodb://$CI_MONGO:27017/blog_test \
            node:24-bookworm-slim sh -c "npm ci && npm test"
        '''
      }
      post {
        always {
          sh 'docker rm -f $CI_MONGO || true'
          sh 'docker network rm $CI_NET || true'
        }
      }
    }

    stage('Deploy') {
      steps {
        // 1. donner les nouvelles images à Minikube (comme "minikube image load")
        sh 'docker save --platform linux/amd64 blog-cms-backend:$TAG | docker exec -i minikube ctr -n k8s.io images import -'
        sh 'docker save --platform linux/amd64 blog-cms-frontend:$TAG | docker exec -i minikube ctr -n k8s.io images import -'
        // 2. appliquer les manifestes, avec l'étiquette de ce build
        sh 'kubectl apply -f k8s/00-namespace.yaml'
        sh 'kubectl apply -f k8s/01-mongo.yaml'
        sh 'sed "s|blog-cms-backend:1.0|blog-cms-backend:$TAG|" k8s/02-backend.yaml | kubectl apply -f -'
        sh 'sed "s|blog-cms-frontend:1.0|blog-cms-frontend:$TAG|" k8s/03-frontend.yaml | kubectl apply -f -'
        // 3. attendre la fin de la mise à jour progressive
        sh 'kubectl -n blog-cms rollout status deployment/blog-backend --timeout=180s'
        sh 'kubectl -n blog-cms rollout status deployment/blog-frontend --timeout=120s'
      }
    }

    stage('Verify') {
      steps {
        // l'API répond et MongoDB est joignable, depuis le Pod déployé
        sh '''
          kubectl -n blog-cms exec deploy/blog-backend -- node -e "
            fetch('http://localhost:5000/api/ready')
              .then(r => r.json())
              .then(b => { console.log(b); process.exit(b.mongodb === 'ok' ? 0 : 1) })
              .catch(() => process.exit(1))"
        '''
        sh 'kubectl -n blog-cms get pods -o wide'
      }
    }
  }

  post {
    success { echo "Déploiement réussi : images $TAG en service sur Minikube" }
    failure { echo 'Pipeline en échec : ouvrir la sortie de l étape en rouge' }
  }
}
