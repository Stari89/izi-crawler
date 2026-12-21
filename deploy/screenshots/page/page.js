import {
  choices,
  parseFilter,
  serializeFilter,
  visiblePasses,
  visibleScreens,
  cellFor,
  passLabel,
  rowSizes,
  previewWidth,
  versionedUrl,
  SIZES,
  DEFAULT_SIZE,
  KEYS,
} from './page-model.js';

const PLATFORM_NAMES = { android: 'Android', ios: 'iOS', web: 'Web' };
const DIMENSIONS = [
  { key: 'platforms', legend: 'Platform', label: (v) => PLATFORM_NAMES[v] ?? v },
  { key: 'kinds', legend: 'Kind', label: capitalize },
  { key: 'orientations', legend: 'Orientation', label: capitalize },
];

const SIZE_NAMES = { small: 'Small', medium: 'Medium', large: 'Large' };

function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

// Builds an element: el('a', { href: 'x', class: 'y' }, child, 'text').
function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === false || value === null || value === undefined) continue;
    node.setAttribute(name, value === true ? '' : String(value));
  }
  node.append(...children.filter((child) => child !== null && child !== undefined));
  return node;
}

const $ = (id) => document.getElementById(id);

async function loadRun() {
  const response = await fetch('run.json', { cache: 'no-store' });
  if (!response.ok) throw new Error(`run.json: HTTP ${response.status}`);
  return response.json();
}

function renderHeader(run) {
  const { meta } = run;
  document.title = `Screenshots of ${meta.ref}`;
  $('ref').textContent = meta.ref;
  const when = new Date(meta.startedAt);
  const parts = [el('code', { title: meta.sha }, String(meta.sha).slice(0, 7))];
  if (!Number.isNaN(when.getTime())) {
    const text = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(when);
    parts.push(' · ', el('time', { datetime: meta.startedAt }, text));
  }
  if (/^https?:\/\//.test(meta.runUrl ?? '')) {
    parts.push(' · ', el('a', { href: meta.runUrl, rel: 'noopener' }, 'the run'));
  }
  $('meta').replaceChildren(...parts);

  const lanes = Object.entries(run.platforms ?? {}).filter(([, lane]) => lane.state !== 'shot');
  $('lanes').replaceChildren(
    ...lanes.map(([platform, lane]) =>
      el(
        'li',
        { 'data-state': lane.state },
        el('strong', {}, PLATFORM_NAMES[platform] ?? platform),
        ` · ${laneNote(lane)}`,
      ),
    ),
  );
  $('lanes').hidden = lanes.length === 0;
}

function shortcuts(key, what) {
  return el(
    'span',
    { class: 'shortcuts' },
    el('button', { type: 'button', 'data-all': key, 'aria-label': `Select all ${what}` }, 'all'),
    el('button', { type: 'button', 'data-none': key, 'aria-label': `Select no ${what}` }, 'none'),
  );
}

function checkbox(key, value, text, extra) {
  return el(
    'label',
    { class: 'check' },
    el('input', { type: 'checkbox', name: key, value }),
    el('span', {}, text),
    extra ? el('span', { class: 'extra' }, extra) : null,
  );
}

function dropdown(key, legend, body) {
  return el(
    'details',
    { class: 'drop', 'data-key': key },
    el('summary', {}, `${legend} `, el('span', { class: 'summary-state', 'data-summary': key })),
    el('fieldset', { class: 'panel' }, el('legend', { class: 'visually-hidden' }, legend), shortcuts(key, legend.toLowerCase()), ...body),
  );
}

function renderFilters(run, all) {
  const form = $('filters');
  for (const { key, legend, label } of DIMENSIONS) {
    if (all[key].length === 0) continue;
    form.append(
      el(
        'fieldset',
        { class: 'group' },
        el('legend', {}, legend),
        ...all[key].map((value) => checkbox(key, value, label(value))),
        shortcuts(key, `${legend.toLowerCase()} values`),
      ),
    );
  }

  const devicesBody = all.platforms.map((platform) => {
    const seen = new Set();
    const devices = run.passes.filter((p) => p.platform === platform && !seen.has(p.deviceId) && seen.add(p.deviceId));
    return el(
      'div',
      { class: 'panel-group' },
      el('h3', {}, PLATFORM_NAMES[platform] ?? platform),
      ...devices.map((p) => checkbox('devices', p.deviceId, p.name, p.kind)),
    );
  });
  form.append(dropdown('devices', 'Devices', devicesBody));

  const groupBody = all.groups.map((group) =>
    checkbox('groups', group, group, String(run.screens.filter((s) => s.group === group).length)),
  );
  form.append(dropdown('groups', 'Screens', [el('div', { class: 'panel-group' }, ...groupBody)]));

  form.append(
    el(
      'fieldset',
      { class: 'group sizes' },
      el('legend', {}, 'Size'),
      ...Object.keys(SIZES).map((size) =>
        el(
          'label',
          { class: 'check' },
          el('input', { type: 'radio', name: 'size', value: size }),
          el('span', {}, SIZE_NAMES[size] ?? capitalize(size)),
        ),
      ),
    ),
  );

  form.append(
    el(
      'label',
      { class: 'search' },
      el('span', { class: 'visually-hidden' }, 'Search the screens'),
      el('input', { type: 'search', name: 'search', placeholder: 'Search title or route', autocomplete: 'off', spellcheck: 'false' }),
    ),
  );
}

function renderScreens(run, all) {
  const startSizes = sizesByPass(run, run.passes, DEFAULT_SIZE);
  const sections = run.screens.map((screen) => {
    const rows = all.platforms.map((platform) => {
      const passes = run.passes.filter((p) => p.platform === platform);
      // A lane that recorded nothing for this screen gets one line, not a box per device.
      const lane = run.platforms?.[platform];
      const recorded = passes.some((pass) => run.shots?.[pass.id]?.[screen.index]);
      const body =
        lane && lane.state !== 'shot' && !recorded
          ? el('p', { class: 'row-note' }, laneNote(lane))
          : el('div', { class: 'cells' }, ...passes.map((pass) => renderCell(run, pass, screen, startSizes.get(pass.id))));
      return el(
        'div',
        { class: 'row', 'data-platform': platform },
        el('h3', { class: 'platform' }, PLATFORM_NAMES[platform] ?? platform),
        body,
      );
    });
    const titleId = `screen-${screen.index}`;
    return el(
      'section',
      { class: 'screen', 'data-screen': screen.index, 'aria-labelledby': titleId },
      el(
        'header',
        {},
        el('h2', { id: titleId }, screen.title),
        el('code', { class: 'route' }, screen.route),
        el('span', { class: 'group-name' }, screen.group),
      ),
      ...rows,
    );
  });
  $('screens').replaceChildren(...sections);
  return new Map(sections.map((section, i) => [run.screens[i].index, section]));
}

function laneNote(lane) {
  const state = lane.state === 'failed' ? 'Failed' : 'Not shot';
  return lane.reason ? `${state}: ${lane.reason}` : state;
}

function renderCell(run, pass, screen, size) {
  const cell = cellFor(run, pass, screen);
  const label = passLabel(pass);
  let shot;
  if ('missing' in cell) {
    shot = el('div', { class: 'shot missing' }, el('span', {}, cell.missing));
  } else {
    // When the full PNG is wider than its preview, srcset offers both and `sizes` (kept at the drawn width)
    // lets the browser fetch the full PNG only where the preview would be stretched.
    const fullerThanPreview = cell.width > previewWidth(cell);
    const file = versionedUrl(run, cell.file);
    const preview = versionedUrl(run, cell.preview);
    shot = el(
      'a',
      { class: 'shot', href: file, target: '_blank', rel: 'noopener' },
      // `loading` and `sizes` come before the sources: an image whose source is set first may start loading.
      el('img', {
        loading: 'lazy',
        decoding: 'async',
        width: size.width,
        height: size.height,
        alt: `${screen.title} on ${label}`,
        sizes: fullerThanPreview ? `${size.width}px` : null,
        srcset: fullerThanPreview ? `${preview} ${previewWidth(cell)}w, ${file} ${cell.width}w` : null,
        src: preview,
      }),
    );
  }
  return el('figure', { class: 'cell', 'data-pass': pass.id }, shot, el('figcaption', {}, label));
}

// Drawn sizes for the given passes, one common scale per platform row.
function sizesByPass(run, passes, size) {
  const sizes = new Map();
  for (const platform of new Set(passes.map((p) => p.platform))) {
    for (const [id, drawn] of rowSizes(run, passes.filter((p) => p.platform === platform), size)) sizes.set(id, drawn);
  }
  return sizes;
}

const quote = (value) => `"${CSS.escape(value)}"`;

// One stylesheet carries every pass's size and visibility, so a filter change rewrites a few dozen rules
// instead of rebuilding the ~1,500 cells, and images that stay visible are left alone.
function sizeRules(run, passes, sizes) {
  const rules = [];
  for (const pass of run.passes) {
    const selector = `.cell[data-pass=${quote(pass.id)}]`;
    const size = sizes.get(pass.id);
    if (!size) rules.push(`${selector}{display:none}`);
    else rules.push(`${selector}{width:${size.width}px}`, `${selector} .shot{width:${size.width}px;height:${size.height}px}`);
  }
  const shown = new Set(passes.map((p) => p.platform));
  for (const platform of new Set(run.passes.map((p) => p.platform))) {
    if (!shown.has(platform)) rules.push(`.row[data-platform=${quote(platform)}]{display:none}`);
  }
  return rules.join('\n');
}

function syncControls(filter, all) {
  const form = $('filters');
  for (const input of form.querySelectorAll('input[type=checkbox]')) {
    input.checked = filter[input.name].includes(input.value);
  }
  for (const input of form.querySelectorAll('input[name=size]')) input.checked = input.value === filter.size;
  const search = form.querySelector('input[name=search]');
  if (search.value !== filter.search) search.value = filter.search;
  for (const key of ['devices', 'groups']) {
    const count = filter[key].length;
    const total = all[key].length;
    form.querySelector(`[data-summary=${key}]`).textContent =
      count === total ? 'all' : count === 0 ? 'none' : `${count} of ${total}`;
  }
}

function readControls(filter) {
  const form = $('filters');
  const next = { ...filter };
  for (const key of KEYS) {
    const boxes = [...form.querySelectorAll(`input[type=checkbox][name=${key}]`)];
    if (boxes.length > 0) next[key] = boxes.filter((b) => b.checked).map((b) => b.value);
  }
  next.size = form.querySelector('input[name=size]:checked')?.value ?? filter.size;
  next.search = form.querySelector('input[name=search]').value;
  return next;
}

function start(run) {
  const all = choices(run);
  renderHeader(run);
  renderFilters(run, all);
  const sections = renderScreens(run, all);
  let filter = parseFilter(window.location.search, run);
  let lastLayoutKey = null;
  // The images that offer a full PNG, by pass: their `sizes` follows the drawn width.
  const fullerImages = new Map();
  for (const img of document.querySelectorAll('img[srcset]')) {
    const passId = img.closest('.cell').dataset.pass;
    if (!fullerImages.has(passId)) fullerImages.set(passId, []);
    fullerImages.get(passId).push(img);
  }

  function apply() {
    const query = serializeFilter(filter, run);
    const url = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
    if (url !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
      window.history.replaceState(null, '', url);
    }
    syncControls(filter, all);

    const passes = visiblePasses(run, filter);
    const layoutKey = `${filter.size}:${passes.map((p) => p.id).join(',')}`;
    if (layoutKey !== lastLayoutKey) {
      const sizes = sizesByPass(run, passes, filter.size);
      $('sizes').textContent = sizeRules(run, passes, sizes);
      for (const [passId, images] of fullerImages) {
        const drawn = sizes.get(passId);
        if (!drawn) continue;
        const value = `${drawn.width}px`;
        for (const img of images) if (img.getAttribute('sizes') !== value) img.setAttribute('sizes', value);
      }
      lastLayoutKey = layoutKey;
    }
    const screens = passes.length === 0 ? [] : visibleScreens(run, filter);
    const shown = new Set(screens.map((s) => s.index));
    for (const [index, section] of sections) {
      const hidden = !shown.has(index);
      if (section.hidden !== hidden) section.hidden = hidden;
    }
    $('count').textContent = `${plural(screens.length, 'screen')} × ${plural(passes.length, 'size')}`;
    $('empty').hidden = screens.length > 0;
  }

  const form = $('filters');
  form.addEventListener('submit', (event) => event.preventDefault());
  form.addEventListener('change', () => {
    filter = readControls(filter);
    apply();
  });
  form.addEventListener('input', (event) => {
    if (event.target.name !== 'search') return;
    filter = readControls(filter);
    apply();
  });
  form.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.all) filter = { ...filter, [button.dataset.all]: [...all[button.dataset.all]] };
    else if (button.dataset.none) filter = { ...filter, [button.dataset.none]: [] };
    else return;
    apply();
  });

  // One drop-down open at a time; Escape or a click outside closes it.
  const drops = [...form.querySelectorAll('details.drop')];
  for (const drop of drops) {
    drop.addEventListener('toggle', () => {
      if (drop.open) for (const other of drops) if (other !== drop) other.open = false;
    });
  }
  document.addEventListener('click', (event) => {
    for (const drop of drops) if (drop.open && !drop.contains(event.target)) drop.open = false;
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const open = drops.find((drop) => drop.open);
    if (!open) return;
    open.open = false;
    open.querySelector('summary').focus();
  });

  $('bar').hidden = false;
  apply();
}

loadRun().then(start, (error) => {
  $('meta').textContent = `Could not load this run: ${error.message}`;
});
