# Site lumilooks.luminosweb.com

Site statique de présentation de LumiLooks (HTML, CSS et JavaScript ; `styles.css` est déjà compilé). Version du site : 2.2.1.

## Mise en ligne

1. Copiez le contenu de ce dossier à la racine du site sur le serveur.
2. Placez dans `downloads/` les fichiers de la [Release](https://github.com/LuminosWeb/LumiLooks/releases/latest) correspondante :
   `LumiLooks-<version>-Setup.exe`, `LumiLooks-<version>-macos-arm64.zip`, `LumiLooks-<version>-macos-x64.zip`,
   `lumilooks_<version>_amd64.deb`, `LumiLooks-<version>-linux-x86_64.AppImage` et `SHA512SUMS.txt`.
3. Vérifiez-les : `cd downloads && sha512sum -c SHA512SUMS.txt`.

Le serveur doit accepter les fichiers de plus de 100 Mo (AppImage ≈ 191 Mo). Les installateurs ne sont pas versionnés dans Git.

## Contenu

- Ouverture : la fenêtre de l’application, avec une vidéo avant et après correction. La ligne suit la souris.
- Tout est gratuit, puis les quatre étapes : ajouter, choisir un look, ajuster, exporter. Captures dans `assets/app/`, en clair et en sombre.
- Une vidéo, sept looks : les tables de couleurs sont dans `assets/looks.webp`.
- Essai en ligne : le moteur de couleur (`lumi-engine.js`) étalonne une photo ou une vidéo dans le navigateur, sans envoi.
- Effets d’objectif (`lumi-optics.js`), poids de l’application, questions, téléchargements.
- Thème clair par défaut, thème sombre au choix (mémorisé dans le navigateur).

## Modifier

Le style est écrit avec Tailwind CSS v4 dans `_src/site.css`. Dans `_src/`, lancez `npm install` puis la commande de `package.json` pour refaire `styles.css`.

Les positions de l’image en direct (`.viewer`) et du cadre des étapes (`.steps`) dépendent des captures de l’application : vérifiez-les si vous changez les captures.

Lors d’une nouvelle version, mettez à jour les noms de fichiers, les tailles et les numéros de version dans `index.html` (ouverture, questions, téléchargements).

Vidéos et photos de démonstration : LuminosWeb et Pexels (crédits dans le pied de page).
