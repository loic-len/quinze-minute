# TP de la séance 2 : palier 2 « Lenteur cachée »

Cette semaine, un des 40 restaurants partenaires devient lent : il met entre 3 et 8 secondes à répondre quand on lui envoie une commande. Votre objectif est de le trouver, avec des outils plutôt qu'au hasard, sans perdre le palier 1 en route.

## Ce que fait le palier 2

C'est le palier 1, avec la même courbe et le même redémarrage d'un de vos services à **150 s**, plus une chose : **dès le début du passage**, un restaurant répond en 3 à 8 s à l'envoi en cuisine (`POST /restaurants/{restaurantId}/orders`). C'est toujours le même restaurant pendant tout le passage, mais il est **tiré au hasard à chaque passage** : la réponse d'un autre groupe, ou celle de votre passage précédent, ne vaut rien. Il faut la version 1.1.0 du harnais (dans l'archive de cette séance).

## Pour franchir le palier

1. Les **quatre critères du palier 1** : aucune commande payée perdue, p95 de `POST /orders` au pic sous 1 s, au moins 95 % de commandes terminées, budget de 4 CPU et 4 Go.
2. Le **bon restaurant désigné** au harnais, **pendant le passage** :

   ```bash
   curl -X POST http://localhost:9000/diagnostics/slow-restaurant \
     -H 'content-type: application/json' \
     -d '{"restaurantId": "…", "traceId": "…"}'
   ```

   Depuis un conteneur de la stack, l'adresse est `http://harness:9000`. Le harnais repart de zéro à chaque passage : une désignation envoyée avant ou après le passage ne compte pas. Seule la dernière désignation reçue compte. Le `traceId` est facultatif pour le harnais, mais pas pour moi (voir le point suivant).
3. **Vérifié à la main** :
   - la trace d'une commande lente, **complète d'un bout à l'autre** : une seule trace, de `commandes` jusqu'à `dispatch`, à travers le bus ;
   - un fichier **`SLO.md`** à la racine de votre dépôt, avec vos **trois SLO** : pour chacun, la mesure (SLI), l'objectif, la fenêtre, la requête PromQL qui le mesure, et pourquoi ce chiffre.

Lancer un passage, comme la semaine dernière :

```bash
docker compose exec harness node src/run.ts palier-2
```

## Les quatre chantiers

Un chantier par personne, en parallèle.

1. **Les logs.** Remplacez les `console.log` par [pino](https://getpino.io), structuré en JSON, dans les 4 services. Chaque ligne qui concerne une commande porte son `orderId`, dans le même champ partout. Activez le logger de Fastify. Ne loguez pas les positions GPS.
2. **Les métriques.** Avec [prom-client](https://github.com/siimon/prom-client), exposez `GET /metrics` sur le port 3000 de chaque service : les métriques par défaut, et l'histogramme `http_request_duration_seconds` (labels `method`, `route`, `status_code`) qu'attend le dashboard de départ. Ajoutez ce qui explique le « pourquoi » : l'attente du pool Postgres, les messages du bus en cours de traitement. Prometheus et Grafana sont déjà là (http://localhost:3001).
3. **Les traces.** OpenTelemetry, chargé avant le service avec `node --import`. Vérifiez dans Tempo qu'**une commande donne une seule trace**, à travers RabbitMQ. Pensez au coût : échantillonnez, et ne tracez pas ce qui n'apporte rien.
4. **Les SLO, puis la chasse.** Écrivez les trois SLO de `SLO.md`, avec leur requête PromQL. Ensuite, pendant un passage, trouvez le restaurant lent et désignez-le, avec le `traceId` d'une de ses traces.

**Palier 1 pas encore franchi ?** Deux d'entre vous le finissent d'abord (voir le TP et le mémo de la séance 1), pendant que les deux autres posent les logs et les métriques. Les métriques vous aideront à le finir.

## Pièges connus

- **Mesurer coûte du CPU**, dans le même budget que votre code. Après avoir ajouté l'instrumentation, repassez le palier 1 et comparez à votre mesure précédente.
- **Un service peut rester à fond sans aucun client** une fois instrumenté. Ce n'est pas de la charge : lisez son panneau CPU avant, pendant et après un passage, et cherchez ce qu'il refait sans cesse.
- **Un identifiant dans un label** de métrique crée une série par valeur. L'`orderId` va dans les logs et les traces, jamais dans les labels.
- **Le restaurant lent ne se voit pas dans la moyenne.** Cherchez les spans lentes, et regardez ce qu'elles ont en commun.
- **À 10 % d'échantillonnage, le restaurant lent ne laisse que quelques traces par passage**, parfois une seule, tard. Ne comptez pas sur la chance : les métriques, elles, voient tous les appels. Une métrique dit où chercher, une trace le prouve.
