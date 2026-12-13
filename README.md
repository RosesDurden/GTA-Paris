# Zinc & Bitume

Prototype de jeu d'action et de tir en monde ouvert à la 3e personne, dans un Paris stylisé de fin d'après-midi.
Deux bandes, les Corbeaux et la bande du Canal, s'y disputent les rues.
Il tourne dans le navigateur avec Three.js, cannon-es et TypeScript. La ville, les véhicules, les personnages,
les textures et les sons sont générés par le code : aucun fichier image, modèle ou audio.

C'est un jeu original : nom, héros, véhicules, rues, enseignes et interface sont inventés.

## Lancer le jeu

Node.js 20.19 ou plus récent est nécessaire.

```
npm install && npm run dev
```

Ouvrez ensuite l'adresse affichée (par défaut http://localhost:5173).

| Commande            | Effet                                  |
| ------------------- | -------------------------------------- |
| `npm run dev`       | serveur de développement               |
| `npm run typecheck` | vérification TypeScript                |
| `npm run build`     | vérification puis version de production |
| `npm run preview`   | sert la version de production          |

## Commandes

| Touche              | À pied                              | En voiture                       |
| ------------------- | ----------------------------------- | -------------------------------- |
| ZQSD / WASD         | marcher                             | accélérer, freiner, tourner      |
| Souris              | orienter la caméra                  | regarder autour                  |
| Clic droit          | viser                               | viser par la vitre               |
| Clic gauche         | tirer, frapper                      | tirer (pistolet, mitraillette)   |
| R                   | recharger                           | recharger                        |
| 1 à 5               | choisir une arme                    | choisir une arme                 |
| Molette             | changer d'arme                      | zoom                             |
| G                   | lancer une grenade                  |                                  |
| C                   | s'accroupir, se relever             |                                  |
| Maj                 | courir                              |                                  |
| Espace              | sauter ; roulade en visant          | frein à main                     |
| E                   | acheter chez l'armurier             |                                  |
| F                   | monter dans la voiture              | descendre                        |
| H                   |                                     | klaxon                           |
| M                   | couper ou rétablir le son           | idem                             |
| Échap               | pause                               | pause                            |

Les touches de déplacement suivent leur position physique : rien à régler sur un clavier AZERTY ou QWERTY.

## Règles

- **Combat :** la santé remonte après quatre secondes sans dégât. Accroupi derrière un étal ou une voiture,
  viser suffit à se lever pour tirer par-dessus. Une croix rouge au centre du réticule signale un obstacle devant le canon.
- **Voitures :** trop abîmées, elles prennent feu puis explosent au bout de quelques secondes.
- **Butin :** les adversaires laissent armes, munitions, soins ou argent. D'autres objets sont cachés en ville.
- **Armuriers (€ sur la carte) :** gilet, soins, munitions et grenades pour 150 €.
- **Recherche :** tirs, chocs et vols font monter l'indice, de 1 à 5 étoiles. Les policiers descendent de voiture,
  se mettent à couvert et tirent à partir de trois étoiles ou si vous avez ouvert le feu. Sinon, ils interpellent.
- **Fuite :** restez hors de vue des patrouilles ; elles fouillent autour de votre dernière position connue.
- **Fusillades de rue :** des affrontements éclatent régulièrement dans le quartier, signalés par une croix sur la carte.

| Halo   | Mission                                                              | Départ    |
| ------ | -------------------------------------------------------------------- | --------- |
| Violet | assaut : repousser trois vagues dans un jardin, chef compris         | à pied    |
| Orange | sacoche : la voler à la bande, puis la livrer avec elle aux trousses | à pied    |
| Bleu   | livraison chronométrée en quatre adresses                            | au volant |
| Rouge  | course-poursuite : trois chocs, ou des tirs, pour stopper la voiture | au volant |

## Organisation du code

```
src/
  core/      boucle de jeu, entrées, outils mathématiques
  world/     plan de la ville, immeubles, rues, mobilier, marchés et scènes de rue, feux, Seine et tour, ciel, textures Canvas
  entities/  joueur, véhicules, armes, rendu et animation de la foule
  physics/   monde cannon-es, collisions, lignes de vue, trajectoires des balles
  systems/   combat, bandes armées, trafic, piétons, vie de rue, police, missions, caméra, effets, audio, rendu
  ui/        HUD, mini-carte, écrans
```

Quelques repères pour régler le jeu :

- taille des îlots, largeur des rues et noms : `src/world/CityLayout.ts` ;
- vitesse, puissance et adhérence des voitures : `VEHICLE_SPECS` dans `src/entities/VehicleModel.ts` ;
- densité de circulation et de piétons : constantes en tête de `TrafficSystem.ts` et `PedestrianSystem.ts` ;
- dégâts, cadence et chargeurs : `src/entities/Weapons.ts` ; précision et réflexes adverses : `FighterSystem.ts` ;
- vagues et récompenses : `MissionSystem.ts` ; fréquence des fusillades de rue : `StreetEvents.ts` ;
- étals, musiciens, groupes de passants : `src/world/StreetDecor.ts` ; cyclistes, pigeons, bateaux : `StreetLife.ts` ;
- seuils des étoiles : `WantedSystem.ts` ; nombre de patrouilles : `PoliceSystem.ts` ;
- lumière et brouillard : `src/world/Sky.ts` ; bloom et étalonnage : `src/systems/RenderPipeline.ts`.

En développement, l'objet `jeu` est accessible dans la console du navigateur.

## Choix techniques

- La simulation avance à pas fixe de 60 Hz et l'affichage est interpolé.
- La conduite utilise un modèle de pneus arcade appliqué à un corps rigide cannon-es, qui gère les chocs.
- Les versions récentes de Three.js ont retiré `PCFSoftShadowMap` ; `PCFShadowMap` fournit désormais les ombres douces.
- La résolution de rendu baisse d'elle-même si la machine reste sous 42 images par seconde.
