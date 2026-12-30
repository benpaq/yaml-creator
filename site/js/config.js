/* global __BUILD__ */
// Where things live. Change these if the site or the bot moves.
export const SITE = 'https://yaml.armeniabot.com';
export const ROOMS = 'https://play.armeniabot.com/yaml-rooms';
export const REPO = 'benpaq/yaml-creator';
export const BUILD = typeof __BUILD__ === 'undefined' ? 'dev' : __BUILD__;

const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const override = local ? new URLSearchParams(location.search).get('rooms') : null;
export const roomsUrl = override || ROOMS;
export const roomsSocket = roomsUrl.replace(/^http/, 'ws');
