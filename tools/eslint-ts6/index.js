// typescript-eslint lit le code avec l'API JavaScript du compilateur, que TypeScript 7 (réécrit en Go) n'a plus : il
// exige `typescript` < 6.1. Le projet, lui, est en TypeScript 7. npm ne sait pas donner deux `typescript` différents à
// la racine et à une de ses dépendances directes quand elle le demande en « peer » (`overrides` ne sépare pas : il garde
// celui de la racine). Ce petit paquet a donc ses propres dépendances, avec son TypeScript 6.
//
// À supprimer le jour où typescript-eslint accepte TypeScript 7 : remettre `typescript-eslint` dans le package.json de la
// racine, et l'import direct dans eslint.config.js.
export { default } from 'typescript-eslint'
