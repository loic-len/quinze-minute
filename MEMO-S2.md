# Mémo de la séance 2 : voir à l'intérieur

Ce qu'on a vu en séance, pour s'y retrouver pendant le TP. Les liens mènent à la documentation officielle.

## 1. Trois signaux, trois questions

- **Logs** : « que s'est-il passé ? ». Des événements, un par ligne.
- **Métriques** : « combien, à quel rythme ? ». Des nombres agrégés dans le temps : requêtes par seconde, percentiles, CPU.
- **Traces** : « par où est passée cette commande, et où a-t-elle perdu du temps ? ». Une requête suivie à travers tous les services.
- Aucun ne remplace les autres : **les métriques disent que ça va mal, les traces disent où, les logs disent quoi.**

## 2. Les logs

- **Un log structuré est un log qu'une machine sait lire** : du JSON, un champ par information (niveau, service, `orderId`, durée, message court). On filtre sur un champ au lieu de chercher dans du texte. [pino](https://getpino.io) est la bibliothèque la plus utilisée en Node, et [Fastify l'intègre déjà](https://fastify.dev/docs/latest/Reference/Logging/) : activez son logger pour avoir une ligne par requête, avec sa durée.
- **Un identifiant partout** : le même champ `orderId` dans les 4 services suffit à retrouver l'histoire d'une commande. Avec le `trace_id` dans les logs (l'instrumentation pino d'OpenTelemetry l'ajoute), on passe d'une ligne de log à la trace complète.
- Retrouver une commande : `docker compose logs --no-log-prefix | jq -cR 'fromjson? | select(.orderId == "…")'` (`fromjson?` ignore les lignes qui ne sont pas du JSON) ([jq](https://jqlang.org)).
- **Un log coûte du CPU** : il faut le construire, le sérialiser et l'écrire, sur le thread principal, dans le quota du conteneur. `info` pour les événements métier (créée, payée, livrée, partenaire en erreur), `debug` pour votre machine. Pas une ligne par position GPS : 300 livreurs chaque seconde, ce sont 300 lignes par seconde qui ne servent à personne.

## 3. Les métriques

- **RED, par route** : *Rate* (requêtes par seconde), *Errors* (combien échouent), *Duration* (combien de temps). Toujours par route : `POST /orders` n'a rien à voir avec `GET /health/ready`.
- [prom-client](https://github.com/siimon/prom-client) expose `GET /metrics` en texte. **Prometheus vient lire** (modèle *pull*) toutes les 5 s, sur les 4 services ; c'est déjà configuré dans `starter/observabilite/prometheus.yml`.
- **Un histogramme, pas une moyenne.** Des cases (*buckets*) : chaque case compte les requêtes sous son seuil. Prometheus en tire un percentile :

  ```promql
  histogram_quantile(0.95, sum by (le) (
    rate(http_request_duration_seconds_bucket{method="POST", route="/orders"}[1m])))
  ```

  La précision dépend des cases : prévoyez-en de part et d'autre de votre seuil (1 s pour le palier). [Histograms (Prometheus)](https://prometheus.io/docs/practices/histograms/)
- **Un flux n'a pas de durée de réponse.** Une connexion SSE (`GET /orders/:orderId/events`) reste ouverte pendant toute la commande : dans l'histogramme, elle tombe dans la dernière case et affiche un p99 de 10 s qui ne veut rien dire. Excluez les routes de flux (et `/metrics`) de l'histogramme.
- **Cardinalité** : chaque combinaison de labels est une série. `route="/orders/:id"` donne quelques séries ; l'URL réelle en donne une par commande, et Prometheus finit par saturer. **Un identifiant va dans un log ou une trace, jamais dans un label.** [Naming and labels](https://prometheus.io/docs/practices/naming/#labels)
- **Ce qui explique le pourquoi** : `collectDefaultMetrics()` donne gratuitement le retard de l'event loop (`nodejs_eventloop_lag_p99_seconds`), le garbage collector et le CPU du process (`process_cpu_seconds_total`). À ajouter vous-mêmes : les requêtes qui attendent une connexion au pool Postgres (`pool.waitingCount` de node-postgres), les messages du bus en cours de traitement.
- **L'ordre de lecture pendant un incident** : le p95 par route (qui souffre ?), le CPU par service (qui est au plafond ?), le retard de l'event loop (le thread est-il libre ?), l'attente du pool (qui attend Postgres ?).

## 4. Les traces

- **Une span** est une étape (un appel HTTP, une requête SQL, un message), avec son début, sa fin et son service. Les spans d'une même requête, reliées par le même `trace_id`, forment **la trace**. Dans la vue en cascade, la largeur d'une barre est sa durée.
- [OpenTelemetry](https://opentelemetry.io/docs/languages/js/) est le standard ouvert. L'auto-instrumentation crée les spans de HTTP, fetch, Fastify, pg, ioredis et amqplib sans toucher à votre code.
- **Le fichier d'instrumentation se charge avant le service** : `node --import ./lib/otel.ts services/<nom>/main.ts`. Chargé après, les modules sont déjà importés et ne sont pas instrumentés. En ESM, enregistrez d'abord le hook (`register('@opentelemetry/instrumentation/hook.mjs', import.meta.url)` de `node:module`), puis importez le SDK avec des `await import(…)`.
- L'adresse de Tempo (`OTEL_EXPORTER_OTLP_ENDPOINT`) et le nom de chaque service (`OTEL_SERVICE_NAME`) sont déjà dans le `compose.yaml` du starter.
- **Le contexte doit traverser le bus.** Entre deux services, la commande passe par un message RabbitMQ. Sans l'en-tête `traceparent` dans le message, chaque service démarre une trace neuve et vous obtenez des morceaux. L'instrumentation d'amqplib l'écrit à la publication et le relit à la réception ; si vous publiez autrement, faites-le vous-mêmes ([propagation](https://opentelemetry.io/docs/concepts/context-propagation/)). Vérifiez dans Tempo : **une commande, une seule trace**.
- **Chercher la span lente** : dans Grafana, *Explore* → Tempo, recherche par service et par **durée minimale**. Puis regardez ce que les spans lentes ont en commun : pour un appel HTTP sortant, l'URL appelée est un attribut de la span.
- **Une métrique dit où chercher, une trace le prouve.** Les traces sont échantillonnées, les métriques non : une cause rare (un appel sur quarante, par exemple) laisse très peu de traces. Un histogramme de vos appels sortants, avec un libellé à cardinalité bornée (jamais un identifiant de commande), la montre à chaque passage ; ouvrez ensuite une trace de ce cas-là.

## 5. Ce que coûte la mesure

- L'auto-instrumentation complète crée **une span par requête Postgres, par appel Redis et par message**. Chaque span se construit, s'envoie, et consomme du CPU dans votre budget.
- **Échantillonner** : ne garder qu'une partie des traces, décidée **au début de la trace** et respectée par tous les services, pour qu'une trace gardée le soit en entier :

  ```bash
  OTEL_TRACES_SAMPLER=parentbased_traceidratio
  OTEL_TRACES_SAMPLER_ARG=0.1
  ```

  Ne tracez pas ce qui n'apporte rien et arrive très souvent (positions GPS, `/metrics`, `/health/*`). **Les métriques, elles, restent exhaustives** : elles comptent tout, les traces racontent des exemples. [Sampling](https://opentelemetry.io/docs/concepts/sampling/)
- **Une cause se lit, elle ne se devine pas.** Un service à fond de CPU sans aucune requête, ce n'est pas un problème de charge : il a une cause. Lisez le panneau CPU par service avant, pendant et après un passage, et demandez-vous ce que chaque process (et chaque thread) refait à chaque fois. Ma référence l'a trouvée ; la réponse ouvre la séance 3.

## 6. Ce qu'on promet : les SLO

- **SLI** : la mesure. Par exemple, la part des `POST /orders` qui répondent en moins d'une seconde.
- **SLO** : l'objectif sur cette mesure, avec une fenêtre. Le critère du palier en est un : 95 % des `POST /orders` en moins d'1 s, au pic.
- **Le budget d'erreur** : promettre 95 %, c'est accepter 5 % d'échecs. À 12 commandes par seconde, ça fait 36 requêtes lentes par minute. Tant qu'il en reste, on livre et on prend des risques ; quand il est consommé, on arrête les nouveautés et on répare. [SRE Book : Service Level Objectives](https://sre.google/sre-book/service-level-objectives/)
- **Un bon SLO se mesure avec ce que vous avez déjà** (un histogramme, un compteur). Si vous ne savez pas comment le mesurer, ce n'est pas encore un SLO. Dans `SLO.md` : la mesure, l'objectif, la fenêtre, la requête PromQL, et pourquoi ce chiffre.

## À retenir

Les métriques disent que ça va mal, les traces disent où, les logs disent quoi. Un identifiant partout, jamais dans un label. Mesurer coûte : on échantillonne les traces, pas les métriques. Et une cause se lit sur un dashboard, elle ne se devine pas.
