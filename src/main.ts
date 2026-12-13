import { Game } from './core/Game';

const container = document.querySelector<HTMLElement>('#app');
if (!container) throw new Error('Conteneur #app introuvable');

try {
  const game = new Game(container);
  game.start();
  // Accès console en développement uniquement, pour les essais et les réglages.
  if (import.meta.env.DEV) Object.assign(window, { jeu: game });
} catch (error) {
  console.error(error);
  const message = document.createElement('p');
  message.style.cssText = 'position:fixed;inset:0;margin:auto;height:4em;text-align:center;font:18px sans-serif;color:#f7f4ea';
  message.textContent = 'Le jeu n’a pas pu démarrer. Vérifiez que WebGL 2 est activé dans votre navigateur.';
  container.append(message);
}
