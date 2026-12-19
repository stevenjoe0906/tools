import './styles.css';
import { mountEpubConverter } from './tools/epub/view';

interface Tool {
  id: string;
  title: string;
  description: string;
  category: string;
  mount: (root: HTMLElement) => () => void;
}

const tools: Tool[] = [
  {
    id: 'epub-converter',
    title: 'EPUB Converter',
    description: 'Turn plain text into an ebook or add a new cover to an existing EPUB.',
    category: 'Documents',
    mount: mountEpubConverter
  }
];

const app = document.querySelector<HTMLElement>('#app')!;
app.innerHTML = `
  <header class="site-header"><div class="shell header-layout">
    <a class="brand" href="#/" aria-label="Tools home"><span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i><i></i></span>Tools<span class="brand-dot">.</span></a>
    <a class="nav-link" href="#/">All tools</a>
  </div></header>
  <main class="shell" id="main"></main>
  <footer class="shell footer"><span>Tools</span><span>Private by design. Files stay on your device.</span></footer>
`;

const main = document.querySelector<HTMLElement>('#main')!;
let cleanup: (() => void) | undefined;

function show() {
  cleanup?.();
  cleanup = undefined;
  const route = location.hash.replace(/^#\/?/, '').replace(/\/$/, '');
  const tool = tools.find(item => item.id === route);
  main.replaceChildren();
  if (tool) {
    document.title = tool.title + ' · Tools';
    cleanup = tool.mount(main);
  } else {
    document.title = 'Tools';
    main.innerHTML = `
      <section class="directory">
        <h1>All tools</h1>
        <p class="lead">Simple, focused utilities that work directly in your browser.</p>
        <div class="tool-grid"></div>
      </section>
    `;
    const grid = main.querySelector('.tool-grid')!;
    for (const item of tools) {
      const card = document.createElement('a');
      card.className = 'tool-card';
      card.href = '#/' + item.id;
      card.innerHTML = '<div class="tool-icon"><span class="book-icon" aria-hidden="true"></span></div><div class="tool-info"><span class="tool-category"></span><h3></h3><p></p></div><span class="tool-arrow" aria-hidden="true">↗</span>';
      card.querySelector('.tool-category')!.textContent = item.category;
      card.querySelector('h3')!.textContent = item.title;
      card.querySelector('p')!.textContent = item.description;
      grid.append(card);
    }
  }
  window.scrollTo(0,0);
}
window.addEventListener('hashchange', show);
show();
