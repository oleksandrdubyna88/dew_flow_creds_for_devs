// Every picture of the help, by its file name. A scene answers the size of the file it wrote.
'use strict';

const groups = ['./scenes-entries.cjs', './scenes-terminals.cjs', './scenes-agents.cjs', './scenes-vault.cjs'].map((file) => require(file).SCENES);
const SCENES = Object.fromEntries(groups.flatMap((scenes) => Object.entries(scenes)).map(([name, scene]) => [name, typeof scene === 'function' ? { world: 'one', act: scene } : scene]));

module.exports = { SCENES };
