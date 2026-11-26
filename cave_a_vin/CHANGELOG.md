# Journal des modifications

## 1.32.0

## 1.28.4 — scan et type de boisson (fork vico34)

- **Envies** : scannez un code-barres pour préremplir le nom, les détails et le type de boisson, sans toucher au stock. Un autre code remplace le brouillon.
- **Collection** : le scan reprend le type de la fiche locale ou propose celui du catalogue. L’ajout par photo peut aussi le suggérer. Si le type est inconnu ou si les sources se contredisent, le formulaire demande de choisir entre vin, bière et spiritueux.
- Le formulaire d’ajout assisté reprend le millésime du catalogue s’il manque et convertit la contenance détectée des spiritueux en millilitres. Vérifiez ces champs avant de valider.

## 1.28.3 — capteurs par cave et lots de bière (fork vico34)

- Chaque cave peut utiliser son propre capteur de température et son propre capteur d’humidité. Les étagères partagent les capteurs de leur cave.
- Une même bière peut avoir plusieurs lots avec des dates de durabilité distinctes. Les lots sont conservés dans les sauvegardes JSON. La sortie directe par lot n’est pas disponible dans cette version.

## 1.28.2 — spiritueux, historique et suivi des bières (fork vico34)

- Spiritueux : fiches dédiées, suivi par bouteille ouverte et volume restant, service d’un verre sans sortie de stock et sortie sur sélection d’une bouteille précise. Trois capteurs Home Assistant et conservation du journal des volumes dans la sauvegarde JSON.
- Scan : pour un code-barres connu, choix explicite de l’action avant toute modification du stock.

- Historique : recherche par nom ou commentaire, filtres par période et type de mouvement, export CSV des résultats (1 000 mouvements maximum).
- Bières : recherche par style, tri par date de durabilité minimale (DDM), filtres et suivi des échéances. Deux capteurs Home Assistant comptent les unités dont la DDM arrive sous 30 jours ou est dépassée, sans notification automatique.
- Configuration Home Assistant : aide corrigée en français, anglais et italien ; nom d’hôte seul accepté ; adresse invalide distinguée d’un module qui ne répond pas.

## 1.28.1 — édition vins et bières (fork vico34)

- **Valeur des vins plus juste, toute seule** :
  - l'IA part du **prix payé** (et de l'année d'achat) comme repère, au lieu de deviner à partir du seul nom ;
  - elle est interrogée **trois fois** et Tessvine garde l'avis du milieu : les réponses farfelues sont écartées ;
  - chaque vin reçoit une **fourchette** (bas et haut du marché), visible sur sa fiche, et la valeur de la cave aussi ;
  - les valeurs sont **réestimées tous les trois mois**, et toutes une première fois avec cette méthode juste après
    la mise à jour ;
  - une valeur **corrigée à la main** n'est plus jamais remplacée ; l'effacer la rend à l'IA.

## 1.31.0

- **Envies repensées** : la liste revient telle qu'avant. « Ajouter » ouvre directement l'appareil photo pour l'étiquette,
  puis demande le verso ; chacune des deux photos peut être ignorée. L'IA remplit la fiche, à vérifier avant
  d'enregistrer. Toucher une envie ouvre sa **fiche complète** : photos (verso derrière le bouton « retourner »),
  domaine, appellation, millésime, prix estimé, notes… et un bouton **« Je l'ai acheté : ajouter à ma cave »** qui
  reprend la fiche dans le formulaire d'ajout.
- **Intégration 1.2.0 : adresse trouvée toute seule.** Avec le module complémentaire, l'adresse est déjà remplie à
  l'ajout de l'intégration ; si l'adresse de Home Assistant est saisie par erreur, celle du module est essayée.
- Le module est désormais préparé et testé automatiquement sur GitHub à chaque version.

## 1.30.0

- **Vins prévus pour chaque casier (#26)** : dans le réglage d'une cave ou d'une étagère, on coche les vins prévus
  (rouges, blancs, rosés…). Un frigo réglé pour les blancs ne se voit plus proposer de rouges dans les places libres
  et les suggestions ; on peut toujours y ranger un rouge soi-même, Tessvine le signale simplement. Les pastilles de
  couleur à côté du nom du casier rappellent le réglage. Rien ne change sans réglage : tous les vins sont prévus.
- **Nouvelles photos de présentation** (français et anglais).

## 1.29.0

- **Contre-étiquette gardée (#31)** : la photo du verso prise à l'ajout est conservée dans la fiche du vin. Elle se
  consulte avec le petit bouton « retourner » en haut à droite de la photo, et peut être ajoutée, changée ou retirée
  sans toucher à l'étiquette.
- **Envies avec photos (#35)** : une envie peut s'ajouter en photographiant l'étiquette et le verso ; l'IA remplit le nom
  et les détails (prix estimé compris). Pratique pour garder la trace d'une bouteille bue au restaurant. Les photos
  se retrouvent en touchant la vignette de l'envie.

## 1.28.1

- **Ajout de l'intégration** : correction du message « Translation error: INVALID_TAG » qui cachait l'explication
  de l'adresse à saisir. L'adresse à mettre est `http://NOM_D_HOTE_DU_MODULE:8099` (nom d'hôte dans l'onglet Info du module).
- Ajout des fiches bière : brasserie, style, format, degré et date de durabilité minimale. Filtre dédié dans la collection, scanner, entrées, sorties et déplacements sur le plan de cave.
- Les bases et sauvegardes précédentes restent lisibles. CSV et JSON conservent les nouveaux champs. Les estimations de garde et les accords mets-vins restent réservés au vin.
- Nouveau capteur Home Assistant **Bières**. Le capteur **Bouteilles** conserve le total général.

## 1.28.0

- **Noter un vin plus tard (#29)** : dans l'historique et la fiche d'un vin, un lien « Noter » sur chaque sortie permet
  d'ajouter (ou de corriger) la note et le commentaire de dégustation après coup.
- **Une IA pour la garde, une IA de secours (#30)** : dans les Réglages, on peut choisir une IA pour lire les étiquettes,
  une autre pour estimer la garde et la valeur, et une IA de secours utilisée si la première échoue ou est surchargée.
- **Mises à jour (#25)** : les Réglages indiquent si Tessvine est à jour ou si une nouvelle version est disponible.
- **Rangement (#28)** : les numéros « Rangée 1, 2… » s'affichent aussi quand on choisit l'emplacement d'une bouteille,
  et le plan ne défile plus séparément de la page.
- **Photos sur ordinateur (#28)** : glisser-déposer des photos sur les cases, glisser une photo sur l'autre pour les
  intervertir, bouton « ⇄ Inverser étiquette et verso » plus visible.
- **Traductions anglaises complétées** (merci à rwatjen, #27).

## 1.27.2

- **Bouton « Localiser » à côté de « Déplacer »** dans la fiche d'un vin : il ouvre le plan de cave avec les bouteilles
  de ce vin qui clignotent. Le bouton en bas de la fiche (carte « Emplacements ») est retiré.

## 1.27.1

- **La bouteille à déplacer clignote sur le plan** : après « Déplacer » (depuis la fiche d'un vin ou le plan), elle
  est mise en évidence à sa place actuelle, et le plan se place dessus.

## 1.27.0

- **Bouton « Déplacer » dans la fiche d'un vin**, à côté de « Déguster / sortir » : on choisit la bouteille sur le plan
  (celle qui clignote) ou « Déplacer les N bouteilles », puis le plan de cave s'ouvre en mode déplacement. Il suffit de
  toucher la nouvelle place, ou d'ouvrir une autre cave avec ses onglets pour l'y emmener (« Ranger ici » dans une cave
  sans plan).

## 1.26.0

- **Couleur du vin visible dans « Mes vins »** : chaque fiche affiche une pastille et la couleur (Rouge, Blanc,
  Effervescent…) avant le domaine. (#21)
- **Tri mémorisé** : le tri choisi dans « Mes vins » (par exemple « à boire en premier ») est conservé sur l'appareil
  d'une visite à l'autre. (#21)
- **Apostrophes dans le nom d'un vin** : le bouton « Ranger ici » affichait des caractères parasites pour un nom comme
  « Moscato d'Asti ». Corrigé par rwatjen, merci ! (#19)

## 1.25.0

Tour complet de l'application : présentation et cohérence.

- **Historique lisible sur téléphone** : une ligne claire par mouvement (vin, date, quantité, note) au lieu d'un
  tableau trop large où les noms étaient coupés mot par mot.
- **Emplacements de la fiche d'un vin** : le casier est maintenant nommé (« Cellier · Cave électrique ») et la position
  n'est plus écrite deux fois.
- **Réglages** : les cartes se rangent sur deux colonnes sans grands vides, et les boutons d'import sont en français
  et dans le style de l'application (au lieu de « Choose File »).
- **Plan de cave** : dans les filtres, l'icône de bouteille ne colle plus au texte ; sur téléphone, la liste « Sans
  emplacement précis » est alignée (statut à gauche, « Déplacer » à droite).
- **Statistiques** : les libellés longs (« Liquoreux / moelleux ») ne sont plus coupés ; les bouteilles qui ne sont
  dans aucune cave s'appellent « Hors cave », pour ne plus les confondre avec les bouteilles « à ranger ».
- **Un seul nom pour sortir une bouteille** : le bouton s'appelle « Déguster / sortir » partout (fiche, plan, Mets &
  Vins).
- **Fenêtres** : la croix suffit pour fermer, le bouton « Fermer » en double est retiré (« Annuler » reste à côté des
  boutons de validation).
- **Historique de la fiche d'un vin** lisible sur téléphone : mouvement et note, date dessous, commentaire en entier.

## 1.24.0

- **Ranger un carton d'un coup** : à l'ajout d'un vin ou de bouteilles, la cave est maintenant proposée d'office
  (la dernière utilisée, ou la première qui a de la place) : le plan s'affiche tout de suite et on touche autant
  d'emplacements que de bouteilles.
- **Bouteilles « à ranger » à la suite** : « Ranger » sur un vin qui a plusieurs bouteilles sans place les range l'une
  après l'autre (« encore 4 bouteilles de ce vin à la suite ») : il suffit de toucher les emplacements. Vers une cave
  sans plan (garage, carton…), « Ranger ici » demande combien de bouteilles déplacer : toutes par défaut. Même chose
  avec « Déplacer » depuis une cave sans plan.
- **Emplacements lisibles par Home Assistant** : chaque bouteille a maintenant son lieu en toutes lettres, avec les
  mêmes noms que le plan (« Cave électrique · Rangée 3 · place 2 », « Armoire · B4 · derrière ») : dans la fiche d'un
  vin (`lieu`), dans « Rechercher un vin » et « Suggérer un vin » (liste `emplacements`). L'action « Sortir une
  bouteille » accepte un `bouteille_id` pour sortir celle-là précisément : un assistant vocal peut dire où est la
  bouteille, puis sortir celle qu'on a prise. (Intégration Home Assistant 1.1.0.)

## 1.23.0

- **Le plan s'affiche quand on sort un vin** : dans « Déguster / sortir », Tessvine montre maintenant le ou les casiers
  où se trouve ce vin, avec le nom de la cave et du casier et les emplacements (ex. « B1, B2 »). Les bouteilles de ce
  vin brillent et celle qui sera sortie clignote : touchez-en une autre pour la choisir. C'est bien cette bouteille-là
  qui est retirée du plan.

## 1.22.0

- **Réduire un casier sans perdre l'étage du bas** : en passant par exemple de 5 à 4 étages alors que l'étage du bas
  contient des bouteilles, Tessvine retire maintenant un étage vide et resserre les bouteilles, au lieu de refuser.
  Même chose pour les colonnes. S'il n'y a pas assez d'étages vides, rien n'est modifié. (#15)
- **Messages d'erreur visibles dans les fenêtres** : ils s'affichaient derrière la fenêtre ouverte et n'étaient
  lisibles qu'après l'avoir fermée. (#15)
- **Croix pour fermer les fenêtres**, toujours visible en haut à droite, même en bas d'une longue fenêtre. (#16)
- **Licence MIT** ajoutée au projet. (#17)

## 1.21.0

Correctifs signalés sur GitHub, merci à tous pour vos retours !

- **Lecture d'étiquette avec l'IA Anthropic (Claude)** : elle échouait (« refusé la demande (500) ») car cette IA
  refuse les bornes minimum/maximum dans le format de réponse demandé. Tessvine ne les envoie plus et vérifie lui-même
  les valeurs reçues. Corrige aussi l'estimation de la garde et de la valeur avec cette IA. (#3)
- **Choix de l'objectif photo** : sur les téléphones à plusieurs objectifs, Tessvine prend maintenant l'objectif
  principal au lieu du grand-angle, qui lisait mal les étiquettes. Un bouton « Objectif » permet d'en changer (le
  choix est mémorisé) et un curseur de zoom apparaît quand le téléphone le permet. (#4)
- **Valeur estimée automatique** : un vin sans valeur estimée (saisi à la main par exemple) la reçoit de l'IA après
  son ajout, puis lors du passage mensuel. Une valeur déjà renseignée n'est jamais remplacée. (#2)
- **Tâche IA toute neuve ignorée** en mode « Automatique » : une tâche IA jamais utilisée est maintenant reconnue. (#10)
- **Docker avec clé d'API** : le contrôle de santé du conteneur n'est plus refusé, le conteneur ne passe plus
  « unhealthy ». (#10)
- **Mets & Vins plus juste** : les accords cherchent des mots entiers. « Fruits de mer » ne compte plus pour un
  dessert, « barbecue » pour un poisson, ni « poulet rôti » pour du bœuf. (#10)

## 1.20.0

Une version faite en grande partie par la communauté : merci à CABESTAN-NET, rwatjen et Matteo Alessani !

- **Étiquette et verso en un seul écran** (CABESTAN-NET) : le bouton « Choisir 2 photos (étiquette + verso) » ouvre
  un panneau à deux emplacements. Touchez chacun pour choisir sa photo, puis « Importer » : l'IA lit l'étiquette et le
  verso en une seule demande. « Inverser » échange les deux photos. Dans un navigateur, « Choisir les 2 d'un coup »
  sélectionne les deux ensemble (masqué dans l'application Home Assistant, qui ne le permet pas).
- **Déplacer une bouteille d'une cave à une autre** (rwatjen), y compris vers ou depuis une cave en rangement libre :
  bouton « Déplacer », puis ouvrez la cave de destination. Les bouteilles d'une cave en rangement libre ne sont plus
  comptées comme « à ranger ».
- **Couronne danoise (DKK) et devise de toute la cave** (rwatjen) : la devise est maintenant commune à tous les
  appareils, et l'IA estime les prix directement dans cette devise. En changeant de devise, Tessvine propose de faire
  réestimer la valeur de tous les vins par l'IA (les prix d'achat ne sont pas convertis).
- **Nouveau sens de rangement « Allongé (alterné) »** (Matteo Alessani) : bouteilles couchées, goulots face à face,
  comme dans certains casiers de cuisine, avec sa variante inversée.
- Traductions anglaise et italienne complétées (rwatjen et Tessvine).

## 1.19.0

- **Tessvine parle italien** 🇮🇹 grâce à une contribution de Matteo Alessani (merci !), complétée pour couvrir toute
  l'application : écrans, fenêtres, messages d'erreur, étapes de la photo, filtre à charbon. L'italien s'active tout
  seul sur un appareil réglé en italien, ou dans Réglages → Affichage → Langue. L'IA remplit les fiches en italien et
  les notifications Home Assistant (fin de garde, occasion, filtre) arrivent en italien. Les écrans d'installation de
  l'application et de l'intégration dans Home Assistant sont aussi traduits.

## 1.18.0

- **Retirer des emplacements** dans « Personnalisez votre rangée » : bouton « Retirer des emplacements », puis touchez
  sur l'aperçu les places qui n'existent pas dans votre casier (coins d'un casier en diagonale, montant…) ; touchez-les
  à nouveau pour les remettre, ou « Tout remettre ». Le plan, le nombre de places et les places libres en tiennent
  compte ; un emplacement occupé ne peut pas être retiré.
- **Traduction anglaise complétée** grâce à une contribution de rwatjen (merci !) : étapes de la photo, messages
  d'erreur, noms des étagères sans nom, et correction des textes du filtre à charbon qui restaient en français.
- **Android : explication quand l'appareil photo ne s'ouvre pas.** L'application Home Assistant Android (jusqu'à la
  2026.10) ne propose que la galerie quand Home Assistant est ouvert avec son adresse locale (http). Tessvine l'indique
  désormais sous « Photographier la bouteille », avec les solutions : photo puis galerie, application Home Assistant
  2026.11 ou plus récente, ou adresse https.

## 1.17.1

- **Tessvine visible par tous les comptes de la maison** : le panneau de la barre latérale n'était accessible qu'aux
  administrateurs de Home Assistant (valeur par défaut des modules complémentaires). Les comptes non administrateurs
  (conjoint, tablette murale en mode kiosque) peuvent maintenant ouvrir la cave, y compris à distance. Les options du
  module (clé d'API, réseau) restent réservées aux administrateurs. Merci pour le signalement !

## 1.17.0

- **Bouton de retour vers Home Assistant** : en haut du menu sur ordinateur, dans « Plus » sur téléphone. Il ramène à
  la page « Aperçu » de Home Assistant, sans recharger. Réglable par chacun dans **Réglages → Bouton de retour vers
  Home Assistant** : afficher ou non, texte du bouton, page de destination (n'importe quel tableau de bord, par exemple
  `/lovelace/0`, ou une adresse complète), avec un bouton « Essayer ».

## 1.16.0

- **Prise de vue guidée** : « Photographier la bouteille » ouvre la caméra avec une **silhouette de bouteille** à
  remplir et le **cadre de l'étiquette** (ou de la contre-étiquette pour le verso), des conseils (bien éclairée, sans
  reflet), le **flash** si le téléphone en a un, puis un aperçu (« Reprendre » / « Utiliser cette photo »). La photo est
  recadrée sur la bouteille, en pleine définition : meilleure lecture de l'étiquette par l'IA et meilleur détourage.
  Demande une adresse sécurisée (https) ; sinon, l'appareil photo du téléphone s'ouvre comme avant.

## 1.15.2

- Correction : la photo détourée **ne garde plus un objet posé à côté de la bouteille** (fruit, verre, ustensile…) :
  seule la bouteille est conservée, avec ce qui est dans son axe (capsule, goulot).

## 1.15.1

- **Statistiques remises en ordre** : chiffres clés en tête (bouteilles, références, valeur, payé, prix moyen d'une
  bouteille, bues dans l'année), puis trois parties — **Composition de la cave** (couleur, garde, région, cave,
  millésime), **Valeur** (classement par prix, sur deux colonnes à l'écran) et **Activité** (derniers mouvements).
  Plus de trous entre les cartes.

## 1.15.0

- **Température et humidité dans le bandeau d'accueil** : les capteurs de la cave s'affichent en grand sous le nombre de
  bouteilles, avec la plage idéale, et passent en rouge s'ils en sortent (« trop humide », « trop chaude »…).
- **Filtre à charbon des caves électriques** (merci pour l'idée !) : durée de vie (3 à 24 mois), date du dernier
  remplacement, bouton **Filtre remplacé**, historique. Rappel dans le bandeau d'accueil et **notification Home
  Assistant** deux semaines avant l'échéance (une fois par échéance). Petit bouton « Filtre » sur chaque cave électrique
  du plan. Dans l'intégration : un capteur « Filtre à charbon » (date du prochain remplacement) par cave suivie et une
  action `cave_a_vin.filtre_remplace`.
- **Statistiques → Par prix** : classement des vins en cave du plus cher au moins cher (prix d'une bouteille), selon
  la **valeur estimée** ou le **prix d'achat**, avec le nombre de bouteilles, le total par vin et le total de la cave.

## 1.14.5

- **Place libre : uniquement des bouteilles en stock.** On ne peut plus « créer » une bouteille en touchant une place
  vide : on y range une bouteille en stock sans place, ou on y **déplace** une bouteille déjà rangée ailleurs (le
  bouton indique d'où elle vient). Le stock ne change pas. Pour un nouvel achat : « Nouveau vin dans cette case ».

## 1.14.4

- **Ranger dans une place libre** : au lieu de listes déroulantes, toutes vos fiches s'affichent avec la bouteille
  dessinée (ou la photo), le nom, le millésime, l'appellation et le stock, avec une recherche. Les bouteilles déjà en
  stock sans place sont proposées en premier ; touchez une fiche, puis « Ranger ici ».

## 1.14.3

- Présentation mise à jour (GitHub et HACS) : nouvelles captures (vue éclatée, réglage d'une rangée, bouteilles
  redessinées), nouveautés récentes, images visibles aussi dans HACS. Version anglaise de la présentation à jour.

## 1.14.2

- Correction : le module **ne plantait plus au démarrage** sur un processeur sans instructions SSE4.2 (x86-64-v2),
  fréquent dans une machine virtuelle Proxmox avec un type de processeur générique. La cave démarre normalement ;
  seul le détourage des photos est désactivé, avec la raison et la solution dans le journal et dans **Réglages → IA,
  photos & étiquettes** (machine virtuelle : type de processeur « host »). Merci pour le signalement détaillé !

## 1.14.1

- **Sens des bouteilles**, rang par rang, comme dans une vraie cave : *Avant* (goulot vers vous), *Arrière* (fond vers
  vous), *Alterné* (goulot et fond l'un après l'autre, en commençant par l'un ou l'autre), *Allongé* (couchées de
  côté, goulot à droite ou à gauche). Choix avec aperçu dans « Personnalisez votre rangée » ; nouvelles bouteilles
  dessinées vues par le fond et de côté.
- Correction : **supprimer une étagère** fonctionne de nouveau (la confirmation se fermait toute seule).
- Casier avec des rangs derrière : le **premier toucher** sur une bouteille ouvre la vue éclatée ; le suivant agit sur
  la bouteille, même au fond.
- **Places libres** en gris clair : un casier vide se distingue bien du fond sombre.
- Sur téléphone, plus d'infobulle qui reste affichée après un toucher.

## 1.14.0

- **Vue éclatée** : touchez le nom d'un casier (« Rangée 3 », « Réfrigérateur »…) : les autres casiers s'estompent et
  ses rangs de derrière glissent au-dessus de celui de devant, chacun sur sa tablette en bois, avec « devant » /
  « derrière ». Toucher un casier estompé le met en avant ; toucher le fond revient à la vue d'ensemble. Une bouteille
  localisée au fond ouvre directement cette vue. Elle remplace les boutons « Tout / Devant / Derrière ».
- **Bouteilles redessinées** : vues presque de face, comme dans une vraie cave (moins inclinées, goulot vers vous),
  et plus serrées : elles se touchent presque, et s'emboîtent dans les creux en quinconce.
- L'aperçu du réglage d'un casier et le choix d'un emplacement montrent aussi les rangs écartés.

## 1.13.1

- **« Personnalisez votre rangée »** : le bouton **+ Rangée** ajoute une étagère dessous ou dessus, ou une colonne à côté,
  avec sa disposition et ses rangs derrière ; le compteur **Rangées identiques** en ajoute plusieurs d'un coup.
- Le réglage d'un casier est plus visible : bouton **✎ Régler** sur chaque casier, et **Modifier** ouvre le réglage
  complet (nom, disposition, rangs derrière).
- L'aperçu de la disposition tient dans la largeur d'un téléphone.

## 1.13.0

- **Disposition réelle des casiers** : largeur, hauteur et **empilement** (aligné, décalé à gauche ou à droite quand
  les bouteilles se calent dans les creux de l'étage du dessous), et jusqu'à 4 **rangs en profondeur** (« rang
  derrière »). Aperçu en direct pendant le réglage, dès la création d'une cave.
- **Lecture des bouteilles** : le plan dessine les bouteilles en quinconce comme dans la vraie cave ; « Tout / Devant /
  Derrière » isole chaque rang, et la position indique le rang (« A3 · derrière »). Une bouteille localisée au fond
  ouvre directement la vue « Derrière ».
- **English version**: l'application est en anglais ou en français selon la langue du téléphone ou du navigateur,
  avec un choix dans **Réglages → Affichage**. **Devise** réglable (€, $, £, CHF). Notifications et textes de l'IA
  dans la langue choisie ; unités des capteurs de l'intégration dans la langue et la devise de Home Assistant.
  README et notice en anglais.
- Correction : modifier le nom d'une cave ne réinitialise plus sa disposition.

## 1.12.0

- **Nouvelle identité visuelle « Chai de nuit »** : anthracite, bordeaux, ivoire et or patiné ; titres, noms de vins
  et chiffres en Cormorant Garamond, interface en Instrument Sans. Thème clair (papier ivoire) et sombre (anthracite)
  selon le réglage de l'appareil. Icônes au trait à la place des émojis dans les boutons. Nouvelle icône.
- **Bouteilles dessinées** d'après chaque vin : bordelaise, bourguignonne, flûte d'Alsace, champagne ; verre teinté
  ou blanc (on voit alors la couleur du vin), capsule, reflets et ombre. L'étiquette porte les vraies informations
  (domaine, nom, appellation, millésime) et s'adapte à la taille d'affichage.
- **Plan de cave** : vitrine sombre où les bouteilles ressortent, formes et couleurs selon le vin, places libres
  discrètes. Zoom (boutons, pincement, Ctrl + molette), « Ajuster à l'écran », taille mémorisée. Recherche dans la
  cave (nom, millésime ou position comme « B4 »), mise en évidence par couleur ou par garde, infobulle au survol,
  vue « Liste » du contenu par casier, fenêtre de bouteille avec son dessin et sa position. Taux de remplissage de
  chaque casier ; caves électriques signalées.
- **Fiche d'un vin** : la bouteille en scène quand il n'y a pas de photo ; millésime mis en valeur.
- **Mes vins** : cartes avec bouteille, appellation, garde ; filtres par couleur en un geste.
- **Accueil** : vins réservés pour une occasion (note personnelle), les plus proches d'abord.
- **Annuler une sortie** : « Annuler » dans le message qui suit la sortie (30 minutes), la bouteille revient à sa place.
- **Note personnelle datée** : une date d'occasion facultative ; Home Assistant le rappelle 7 jours avant.
- **Prix payé** à côté de la valeur estimée sur l'accueil.

## 1.11.0

- **Place libre dans la cave électrique : choisir le vin à y mettre.** Bouton « Choisir un autre vin » dans l'alerte
  de l'accueil : liste des vins avec photo d'étiquette, appellation, garde, valeur et emplacement actuel, puis
  « Ranger » ouvre le plan prêt à le placer.
- **Priorité** : d'abord les vins qui ont le plus d'années de garde devant eux (ceux qui profitent d'une cave stable),
  puis les plus précieux. La température de service n'entre pas en compte ; les vins à garde dépassée et ceux du
  réfrigérateur ne sont pas proposés.

## 1.10.0

- **Page « Statistiques »** (menu) : par couleur, garde, région, millésime, cave et derniers mouvements. Chaque ligne
  ou barre ouvre « Mes vins » filtré (par exemple toutes les bouteilles de 2022, ou celles à l'apogée).
- **Couleurs distinctes par étape de garde** : à garder (bleu), prêt à boire (vert), à l'apogée (or), après l'apogée
  (orange), à boire vite (rouge), dépassée (gris).
- **Place libre** : s'il ne reste aucune bouteille à ranger, la cave propose de déplacer vers la cave électrique la
  plus prestigieuse d'une étagère non réfrigérée (jamais celles du réfrigérateur).
- Mets & Vins : le plat « Barbecue » est retiré (l'ancien nom reste accepté par les scripts).
- « Mes vins » : le badge de filtre dit précisément ce qui est filtré.

## 1.9.1

- **Bouteilles en 3D** sur le plan de cave : vues par le goulot comme dans un vrai casier (corps qui s'enfonce,
  épaule bombée et éclairée, capsule métallisée), plus grandes et qui se chevauchent. Champagnes avec collerette
  dorée, bouchon et muselet.
- Le nom d'un casier, son ❄ et son ✎ sont alignés sur une même ligne.

## 1.9.0

- **Bouteilles réalistes** sur le plan : bouteilles de vin couchées (verre teinté, reflets, capsule métallisée) et
  vraies bouteilles de champagne pour les effervescents (collerette dorée, bouchon et muselet).
- **Caves électriques** : à la création d'une cave ou d'une étagère, et dans leur ✎, la question « Est-ce une cave
  électrique ? ». Seules les caves électriques (❄ sur le plan) déclenchent l'alerte de place libre. Une cave nommée
  « … électrique » est reconnue automatiquement.
- **Casier principal** modifiable comme une étagère : nom, rangées, colonnes, cave électrique.
- **Mets & Vins** : 16 plats précis en tuiles animées (bœuf, agneau, canard, gibier, volaille, porc, poisson, fruits de
  mer, foie gras, fromages, pâtes et pizza, barbecue, épicé, végétarien, dessert, apéritif), chacun avec ses vins ;
  classement par qualité de l'accord puis par urgence ; photo de la bouteille à gauche.
- **Accueil** : « À boire vite » et « Prêts à boire » côte à côte, puis une séparation avant les statistiques.

## 1.8.0

- **Note personnelle** sur un vin (« À boire pour un anniversaire ») : elle clignote en rouge sous le titre de
  la fiche, et sortir ce vin demande « Êtes-vous sûr de vouloir consommer ce vin ? » en rappelant la note.
- **Notifications de fin de garde** (Réglages → Notifications) : Home Assistant prévient quand un vin entre dans sa
  dernière année de garde, au plus 2 fois par vin, à 15 jours d'intervalle. Bouton d'envoi d'un test.
- **Bouteilles non rangées** : nombre sur le plan de cave, liste avec photo d'étiquette, appellation et domaine,
  bouton « Ranger » ; chiffre « à ranger » dans le bandeau de l'accueil.
- **Place libre** : le bandeau de l'accueil signale les places libres et propose d'y mettre la bouteille non rangée
  la plus prestigieuse, puis de choisir l'emplacement sur le plan.
- **Casiers** : nom du casier principal modifiable ; disposition des étagères modifiable (position et casier de
  référence) ; nom d'étagère facultatif ; casiers alignés en haut et empilés en colonnes ; fin trait noir à la place
  de la tablette en bois.
- La bouteille localisée clignote en noir puis en rouge.
- Accueil : « Par couleur », « Par région » et « Par cave » juste sous « À boire vite ».
- « Mes vins » signale un filtre actif, avec un bouton « Tout afficher ».

## 1.7.0

- **Plan de cave redessiné** : un casier de bouteilles couchées vues par le goulot, colorées selon le vin, posées sur
  une tablette. Seule la bouteille dessinée réagit au toucher, plus de clic à côté.
- **Étagères** : bouton « + Étagère » pour ajouter un casier en haut, en bas, à gauche ou à droite d'un autre, avec
  ses propres rangées et colonnes. Chaque étagère se modifie ou se supprime (ses bouteilles restent dans la cave).
- **Localiser une bouteille** : bouton sur la fiche (Emplacements) et petit bouton 📍 sur chaque carte de « Mes vins ».
  Le plan s'ouvre et toutes les bouteilles du vin clignotent.
- **Ranger en touchant le plan** : en enregistrant un vin ou en ajoutant des bouteilles, le plan de la cave choisie
  s'affiche ; on touche les emplacements, les bouteilles y sont rangées.
- **Nom de la cave** modifiable dans Réglages → Ma cave.
- « Ce soir ? » devient **« Mets & Vins »**.

## 1.6.1

- L'appellation (Fitou, Chablis…) s'affiche en premier sous le nom du vin, dans les listes et sur l'accueil : on
  reconnaît un vin même quand son nom de cuvée ne la mentionne pas.

## 1.6.0

- **Ajout d'un vin en deux photos** : l'étiquette, puis le verso (contre-étiquette), qu'on peut ignorer. L'IA lit
  les deux en une seule demande et remplit mieux la fiche (cépages, degré, contenance…). Le verso n'est pas conservé.
- **Le code-barres est récupéré sur la photo du verso** (lu directement sur l'image, sinon recopié par l'IA). Si le
  vin est déjà dans la cave, la cave propose d'y ajouter des bouteilles.
- L'ajout par scan du code-barres disparaît de la page « Ajouter ».
- **Sortir une bouteille par son code-barres** : bouton sur l'accueil et dans « Mes vins ».

## 1.5.0

- **La cave s'appelle désormais Tessvine** (barre latérale de Home Assistant, application, écran d'accueil de
  l'iPhone). Les données, les capteurs et la liste d'envies existants ne changent pas.
- La page principale n'est plus jamais gardée en mémoire par le navigateur : chaque mise à jour s'affiche tout de suite.

## 1.4.2

- Après une mise à jour, l'iPhone (et l'appli Home Assistant) recharge forcément la nouvelle mise en page au lieu de
  garder l'ancienne en mémoire.

## 1.4.1

- **Fiche d'un vin sur iPhone corrigée** : elle gardait la mise en page sur deux colonnes de l'iPad et écrasait le
  texte. Titre, compteur, frise de garde puis boutons en grille de deux.
- **Nouvelle typographie** : titres en Fraunces (police intégrée, fonctionne sans internet), sous-titres en italique.
- Accueil sur iPhone : le statut de garde passe sous le nom du vin, les noms ne sont plus coupés.

## 1.4.0

- **Nouveau design « cave en pierre »** : tons pierre et vert bouteille, lie-de-vin et or pour l'apogée, mode sombre
  « nuit de cave ».
- **Accueil** : le « casier vivant » montre chaque bouteille de la cave par sa couleur, avec le total, la valeur et
  les bouteilles bues dans l'année.
- **iPhone** : barre d'onglets en bas avec un gros bouton « Ajouter » au centre, fenêtres qui montent du bas, filtres
  qui défilent. Icône d'écran d'accueil.
- **iPad et ordinateur** : menu latéral fixe (en icônes sur iPad en portrait).
- IA : le conseil explique quoi faire quand l'intégration d'IA installée ne sait pas faire de « tâche IA ».

## 1.3.6

- Réglages → IA : diagnostic de ce que Home Assistant propose (tâches IA, agents de conversation) et marche à suivre
  adaptée : ajouter une « tâche IA » à une intégration d'IA existante, ou installer une intégration d'IA.
- Le message d'erreur de lecture d'étiquette donne cette même marche à suivre.

## 1.3.5

- **IA choisie automatiquement** : si aucune IA n'est choisie dans les réglages de la cave et que Home Assistant n'a
  pas d'IA « préférée », la cave utilise la première « tâche IA » (AI Task) disponible. Corrige l'erreur
  « No entity_id provided and no preferred entity set ».
- Message clair s'il n'existe aucune IA « tâche IA » dans Home Assistant, avec la marche à suivre.
- Réglages : l'option « Automatique » indique l'IA qui sera utilisée.

## 1.3.4

- **Scan du code-barres beaucoup plus fiable** :
  - codes **verticaux** reconnus (c'est le cas de la plupart des contre-étiquettes sur une bouteille debout) ;
  - photo du code lue à plusieurs tailles, et en recadrant le centre quand le code est petit ;
  - caméra en direct en haute définition avec mise au point continue ;
  - si la caméra en direct est bloquée (fréquent dans le panneau Home Assistant), la fenêtre de scan propose
    directement de **photographier le code-barres** ou de **taper ses chiffres**, avec la raison du blocage.
- **Plan de cave** : dans une case vide, « ➕ Nouveau vin dans cette case » ouvre l'ajout (scan, photo, IA ou saisie)
  et range la bouteille dans cette case. Pour un vin déjà connu trouvé par le scan, « Ajouter des bouteilles » la range
  aussi dans la case. Plusieurs bouteilles : la première dans la case choisie, les suivantes dans les cases libres.

## 1.3.3

- **Photo détourée : gros plan sur l'étiquette** par défaut. Le corps de la bouteille remplit l'image (le col sort du
  cadre), l'étiquette est environ deux fois plus grande et se lit sur la fiche. Le cadrage « Bouteille entière »
  reste disponible dans la fenêtre « 🎨 Fond » et comme réglage par défaut.
- Images mises en scène plus détaillées (1200 × 1600).
- Sur la fiche, toucher la photo l'ouvre en grand, avec un bouton pour voir la photo d'origine.

## 1.3.2

- **Lecture d'étiquette bien plus complète** : l'IA recopie ce qui est écrit (y compris le producteur indiqué dans
  « mis en bouteille par… ») puis complète avec ses connaissances : région et pays d'après l'appellation, couleur,
  cépages habituels, **prix de marché indicatif**, **accords mets-vins** et une courte **description** (dans les notes).
  Avant, la consigne lui demandait de laisser vide tout ce qui n'était pas écrit mot pour mot.
- Couleurs comprises même en texte libre (« Vin rouge », « Champagne brut », « Moelleux »…).
- L'étape de lecture indique les informations trouvées et celles qui restent à compléter.

## 1.3.1

- Le bouton « 🤖 Demander la garde à l'IA » est toujours visible sur la fiche d'un vin ; si l'IA n'est pas
  joignable, il indique pourquoi au lieu d'être caché. Même chose dans les réglages.

## 1.3.0

- **Garde estimée par l'IA de Home Assistant** : pour chaque vin en cave, l'IA estime la fenêtre de dégustation
  (début, apogée, fin) en tenant compte du producteur, de l'appellation, de la qualité du millésime, du prix et du
  format, avec une courte justification et un niveau de confiance. Premier passage au démarrage du module, puis
  **chaque mois** ; les nouveaux vins sont estimés dès leur ajout. Bouton « 🤖 Demander la garde à l'IA » sur la fiche,
  et « Réestimer toute la cave » dans les réglages.
- Une garde **corrigée à la main n'est jamais modifiée** par l'IA : sa suggestion reste affichée sur la fiche.
- **Statuts plus justes** : l'apogée est un plateau limité (environ 40 % du temps entre l'apogée et la fin de garde),
  suivi d'un nouveau statut « Après l'apogée ». Avant, un vin restait « À l'apogée » jusqu'à la fin de sa garde.
- « Apogée dépassée » devient « Garde dépassée ».

## 1.2.1

- Garde des vins **sans millésime** : elle n'est plus « à boire dès maintenant » d'office. Elle est comptée à
  partir de l'année d'achat (première entrée en cave), avec le même potentiel qu'un vin millésimé du même
  niveau : un champagne de grande maison reste à garder plusieurs années, un rosé courant est à boire vite.

## 1.2.0

- **Ajout assisté** (bouton « + Ajouter ») :
  - **scan du code-barres** avec l'appareil photo du téléphone : si le vin est déjà dans la cave, on ajoute
    des bouteilles en un clic ; sinon la fiche est pré-remplie depuis **Open Food Facts** (base libre) ;
  - **photo de la bouteille** si le vin est inconnu : l'**IA de Home Assistant** (action « AI Task ») lit
    l'étiquette et remplit la fiche (nom, domaine, appellation, millésime, couleur…) ;
  - la bouteille est **détourée automatiquement** et posée sur un **fond de cave** au choix (cave voûtée,
    casier en bois, studio bordeaux, pierre claire). Le détourage se fait sur votre installation.
- Bouton « 🎨 Fond » sur la fiche d'un vin pour changer de décor (la photo d'origine est conservée).
- Code-barres enregistré sur la fiche : un nouveau scan retrouve directement le vin.
- Nouveaux réglages : IA à utiliser, qualité du détourage, fond par défaut.
- Le module n'est plus proposé pour les systèmes 32 bits (armv7), abandonnés par Home Assistant.

## 1.1.0

- Estimation de garde plus juste : elle tient compte du prix (prix d'achat ou valeur) et de l'appellation.
  Un Médoc à 5 € n'est plus estimé comme un grand cru : il est classé « vin de tous les jours » (à boire sous 5 ans),
  un Saint-Julien à 60 € « vin de garde », un Côte-Rôtie à 250 € « grand vin de garde ».

## 1.0.0

Première version :

- inventaire des vins (fiche complète, photo d'étiquette, favoris, recherche et filtres) ;
- plan de cave visuel : plusieurs caves, casiers en rangées × colonnes ou rangement libre ;
- fenêtre de garde (à boire à partir de / apogée / avant) avec estimation automatique ;
- sorties avec note sur 5 et commentaire de dégustation, historique complet ;
- « Que boire ce soir ? » : suggestions selon le plat ;
- liste d'envies, exports CSV / JSON, import CSV, restauration de sauvegarde ;
- affichage de la température et de l'humidité de la cave depuis Home Assistant ;
- panneau dans la barre latérale de Home Assistant et découverte automatique de l'intégration.
