const path = require('path');
const {getDefaultConfig, mergeConfig} = require('@react-native/metro-config');

/**
 * Metro configuration
 * https://reactnative.dev/docs/metro
 *
 * The lesson catalog lives in ../content (shared with the server), so Metro must watch it.
 *
 * @type {import('metro-config').MetroConfig}
 */
const config = {
  watchFolders: [path.resolve(__dirname, '../content')],
};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
