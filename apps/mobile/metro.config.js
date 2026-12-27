const { getDefaultConfig } = require('expo/metro-config');
const path = require('node:path');

const config = getDefaultConfig(__dirname);

// Mode aperçu (npm run preview) : l'application réelle avec un faux serveur local, pour contrôler l'interface par profil.
// Jamais actif dans une version installée : la variable n'existe que pour cette commande.
if (process.env.CACAO_PREVIEW === '1') {
  config.resolver.assetExts.push('wasm');
  const next = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (context, name, platform) => (/(^|\/)lib\/supabase$|^\.\/supabase$/.test(name)
    ? { type: 'sourceFile', filePath: path.join(__dirname, 'preview', 'supabase.ts') }
    : (next ?? context.resolveRequest)(context, name, platform));
}

module.exports = config;
