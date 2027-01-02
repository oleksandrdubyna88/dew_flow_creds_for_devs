'use strict';
// Writes HELP.md of the repository from the compiled help (`npm run help:md`).
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
writeFileSync(join(__dirname, '..', '..', 'HELP.md'), require('../out/helpMarkdown.js').publicHelp());
