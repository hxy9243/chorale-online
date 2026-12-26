import { menuPosition } from './vendor/chorale-workspace/workspace.mjs';

export function createStudioContextMenu(menu) {
  let trigger;
  menu.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') {
      menu.hidePopover();
      return;
    }
    const steps = { ArrowDown: 1, ArrowUp: -1 };
    if (!Object.hasOwn(steps, event.key) && !['Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const items = [...menu.querySelectorAll('button:not(:disabled)')];
    const current = items.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (current + steps[event.key] + items.length) % items.length;
    items[next]?.focus({ preventScroll: true });
  });
  menu.addEventListener('toggle', (event) => {
    if (event.newState !== 'closed') return;
    if (menu.contains(document.activeElement) || document.activeElement === document.body) trigger?.focus({ preventScroll: true });
  });
  menu.addEventListener('contextmenu', (event) => event.preventDefault());
  for (const name of ['wheel', 'touchmove']) {
    document.addEventListener(name, (event) => {
      if (menu.matches(':popover-open') && !menu.contains(event.target)) menu.hidePopover();
    }, { passive: true });
  }
  window.addEventListener('resize', () => menu.hidePopover());

  return function openMenu({ x, y, from, title, actions }) {
    trigger = from;
    menu.setAttribute('aria-label', title);
    const heading = document.createElement('h2');
    heading.textContent = title;
    menu.replaceChildren(heading);
    for (const { label, run, disabled } of actions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      button.textContent = label;
      button.disabled = Boolean(disabled);
      button.addEventListener('click', () => {
        menu.hidePopover();
        run();
      });
      menu.append(button);
    }
    if (!menu.matches(':popover-open')) menu.showPopover();
    const { width, height } = menu.getBoundingClientRect();
    const position = menuPosition({ x, y, width, height, viewportWidth: innerWidth, viewportHeight: innerHeight });
    menu.style.left = position.left + 'px';
    menu.style.top = position.top + 'px';
    menu.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
  };
}

export function contextPoint(event, target) {
  if (event.type === 'contextmenu' && (event.clientX || event.clientY)) {
    return { x: event.clientX, y: event.clientY };
  }
  const bounds = target.getBoundingClientRect();
  return { x: bounds.left + 12, y: bounds.bottom };
}

export function isContextKey(event) {
  return event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10');
}
