import { CATEGORIES, findTool } from './modules/registry.js?v=6';
import { h, clear, iconEl, toast } from './core/dom.js';
import { icon } from './core/icons.js';

const navEl = document.getElementById('nav');
const viewEl = document.getElementById('view');
let cleanup = null;

/* ---------------- navigation ---------------- */
function buildNav() {
  navEl.replaceChildren(...CATEGORIES.map((category) => h('div', { class: 'nav-section' },
    h('div', { class: 'nav-label', text: category.name }),
    ...category.tools.map((tool) => navLink(category, tool)),
  )));
}

function navLink(category, tool) {
  if (tool.soon || category.soon) {
    return h('span', {
      class: 'nav-link soon',
      attrs: { role: 'link', 'aria-disabled': 'true' },
      onclick: () => toast(`« ${tool.name} » arrive bientôt.`, 'info', 2200),
    },
      iconEl(tool.icon, 16),
      h('span', { text: tool.short || tool.name }),
      h('span', { class: 'nav-tag', text: 'bientôt' }),
    );
  }
  return h('a', {
    class: 'nav-link',
    href: `#/${category.id}/${tool.id}`,
    dataset: { route: `#/${category.id}/${tool.id}` },
  },
    iconEl(tool.icon, 16),
    h('span', { text: tool.short || tool.name }),
  );
}

function markNav() {
  const route = location.hash || '#/';
  for (const link of navEl.querySelectorAll('.nav-link[data-route]')) {
    link.classList.toggle('active', link.dataset.route === route);
  }
}

/* ---------------- pages ---------------- */
function renderHome() {
  viewEl.append(
    h('section', { class: 'hero' },
      h('span', { class: 'eyebrow', html: `${iconEl('sparkles', 13).innerHTML}<span>Boîte à outils locale</span>` }),
      h('h1', {}, 'Convertis et modifie ', h('span', { text: 'tous tes fichiers' }), ', sans les envoyer ailleurs.'),
      h('p', { text: 'Fusionne, découpe, réorganise et convertis tes PDF directement dans le navigateur. D’autres modules (images, audio, vidéo, documents) viendront s’ajouter au fil du temps.' }),
    ),
    ...CATEGORIES.map((category) => {
      const available = category.tools.filter((tool) => !tool.soon && !category.soon);
      return h('section', {},
        h('div', { class: 'section-head' },
          h('h2', { text: category.name }),
          h('span', { class: 'count', text: available.length ? `${available.length} outil${available.length > 1 ? 's' : ''}` : 'bientôt' }),
        ),
        h('div', { class: 'cards' }, ...category.tools.map((tool) => toolCard(category, tool))),
      );
    }),
  );
}

function toolCard(category, tool) {
  const soon = tool.soon || category.soon;
  const body = [
    h('div', { class: 'card-icon', html: icon(tool.icon, 19) }),
    h('h3', { text: tool.name }),
    h('p', { text: tool.description || '' }),
  ];
  if (soon) {
    return h('div', { class: 'card disabled' }, ...body, h('span', { class: 'badge-soon', text: 'bientôt' }));
  }
  return h('a', { class: 'card', href: `#/${category.id}/${tool.id}` }, ...body);
}

function renderTool(category, tool) {
  const container = h('div', { class: 'tool-body' });
  viewEl.append(
    h('div', { class: 'tool-head' },
      h('a', { class: 'back', href: '#/' }, iconEl('arrowLeft', 14), h('span', { text: 'Tous les outils' })),
      h('div', { class: 'tool-title' },
        h('div', { class: 'card-icon', html: icon(tool.icon, 20) }),
        h('h1', { text: tool.name }),
      ),
      h('p', { text: tool.description || '' }),
    ),
    container,
  );
  const result = tool.render(container);
  if (typeof result === 'function') cleanup = result;
}

/* ---------------- routage ---------------- */
function render() {
  if (typeof cleanup === 'function') {
    try { cleanup(); } catch (err) { console.warn(err); }
  }
  cleanup = null;
  clear(viewEl);

  const raw = location.hash.replace(/^#\/?/, '');
  const [categoryId, toolId] = raw.split('/');
  const { category, tool } = findTool(categoryId, toolId);

  if (category && tool && !tool.soon && !category.soon) renderTool(category, tool);
  else renderHome();

  markNav();
  window.scrollTo({ top: 0 });
}

buildNav();
window.addEventListener('hashchange', render);
render();

/* ---------------- erreurs globales ---------------- */
window.addEventListener('unhandledrejection', (event) => {
  console.error(event.reason);
  toast(event.reason?.message || 'Une erreur inattendue est survenue.', 'error', 6000);
});
