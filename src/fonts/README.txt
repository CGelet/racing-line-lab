Inter and Titillium Web, served from the site itself so visitors' browsers never contact Google Fonts.
Both are under the SIL Open Font License 1.1 (OFL-Inter.txt, OFL-TitilliumWeb.txt). Latin and Latin Extended subsets,
woff2, as Google Fonts serves them. The @font-face rules are in src/app.html; scripts/build.js copies this folder to
dist/fonts. Where the folder isn't next to the page (file://, a Claude artifact) the page falls back to system fonts.
