# Site lumilooks.luminosweb.com

Site statique de présentation de LumiLooks (HTML, CSS et JavaScript, sans étape de build). Version du site : 2.1.0.

## Mise en ligne

1. Copiez le contenu de ce dossier à la racine du site sur le serveur.
2. Les boutons macOS et Linux pointent vers la Release GitHub ; le bouton Windows vers `downloads/`. Pour tout héberger sur le serveur, placez dans `downloads/` les fichiers de la [Release](https://github.com/LuminosWeb/LumiLooks/releases/latest) correspondante :
   `LumiLooks-<version>-Setup.exe`, `LumiLooks-<version>-macos-arm64.zip`, `LumiLooks-<version>-macos-x64.zip`,
   `lumilooks_<version>_amd64.deb`, `LumiLooks-<version>-linux-x86_64.AppImage` et `SHA512SUMS.txt`.
3. Vérifiez-les : `cd downloads && sha512sum -c SHA512SUMS.txt`.

Le serveur doit accepter les fichiers de plus de 100 Mo (AppImage ≈ 191 Mo). Les installateurs ne sont pas versionnés dans Git.

## Contenu

- Thème clair par défaut, thème sombre au choix (mémorisé dans le navigateur).
- Hero vidéo : une ville au crépuscule réétalonnée en continu par une tête de lecture violette (Golden hour, Midnight violet, Anamorphic night, original).
- **Nouveau dans la 2.1** : flou de mouvement façon RSMB (bascule Avant / Après ↔ vecteurs de mouvement), export de plusieurs médias, onglet « Mes looks » et cercle de balance des blancs, autres améliorations. Captures dans `assets/new/`, en thème sombre et clair.
- En pratique : cinq démonstrations filmées dans l’application (look, intensité et Avant / Après, courbes, montage vidéo, export), `assets/clips/`.
- Effets visuels : rendus du moteur (`assets/effects/`) et démonstration de l’onglet Effets.
- Espace de travail : panneaux repliables (`assets/panels/`) et passage clair / sombre.
- Démo en ligne : le moteur couleur (`lumi-engine.js`) étalonne une photo ou une vidéo dans le navigateur, sans envoi.
- Pellicule des looks, film de présentation lu depuis le CDN LuminosWeb, téléchargements, FAQ.
- Pied de page avec accès au dépôt GitHub, aux notes de version et aux sommes SHA-512.

Lors d’une nouvelle version, mettez à jour les noms de fichiers, tailles et numéro de version dans `index.html` (sections hero, téléchargements et pied de page).

Médias de démonstration : vidéos et photos Pexels (licence Pexels, crédits dans le pied de page).
