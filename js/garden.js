(function (TFU) {
  'use strict';

  const { h, dates, fmt, store } = TFU;
  const leavesPerFlower = 5;
  const mostBranches = 24; // after 120 leaves the oldest branches go, so the plant stays quick to draw and scroll
  const memoryPage = 12;
  let memoriesShown = memoryPage; // kept while the app is open, so saving a title doesn't fold the list

  function svg(tag, attributes, ...children) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    node.append(...children);
    return node;
  }

  function branch(index, bottom, leafCount, side) {
    const direction = side % 2 ? -1 : 1;
    const branchY = bottom - 29 - index * 56;
    const leaves = Array.from({ length: leafCount }, (_, step) => {
      const x = 14 + step * 10;
      const y = -15 - step * 8;
      const angle = step % 2 ? 40 : -55;
      const bend = step % 2 ? -1 : 1;
      return svg('g', { transform: `translate(${x} ${y}) rotate(${angle}) scale(1 ${bend})` },
        svg('path', { class: 'plant-leaf grown', d: 'M 0 0 Q 5 -14 28 -12 Q 23 3 0 0 Z' }),
        svg('path', { class: 'plant-vein', d: 'M 0 0 Q 10 -6 22 -9' }));
    });
    const pieces = [svg('path', { class: 'plant-stalk', d: 'M 0 0 Q 31 -32 66 -56' }), ...leaves];
    if (leafCount === leavesPerFlower) {
      pieces.push(svg('g', { class: 'plant-flower', transform: 'translate(66 -56)' },
        ...Array.from({ length: 5 }, (_, petal) => svg('ellipse', {
          cx: 0, cy: -9, rx: 5, ry: 10, transform: `rotate(${petal * 72})`,
        })),
        svg('circle', { r: 4 })));
    }
    return svg('g', { transform: `translate(160 ${branchY}) scale(${direction} 1)` }, ...pieces);
  }

  function plant(leaves, flowers) {
    const grown = Math.ceil(leaves / leavesPerFlower);
    const branches = Math.min(mostBranches, grown);
    const gone = grown - branches;
    const height = Math.max(212, 144 + branches * 56);
    const bottom = height - 40;
    const visibleBranches = Array.from({ length: branches }, (_, index) =>
      branch(index, bottom, Math.min(leavesPerFlower, leaves - (gone + index) * leavesPerFlower), gone + index));

    const picture = svg('svg', {
      class: 'garden-plant', viewBox: `0 0 320 ${height}`, role: 'img',
      'aria-label': `Your plant: ${leaves} ${leaves === 1 ? 'leaf' : 'leaves'}, ${flowers} ${flowers === 1 ? 'flower' : 'flowers'}`,
    },
      svg('path', { class: 'window-line', d: `M 32 0 V ${height - 13} M 288 0 V ${height - 13} M 0 ${height - 13} H 320` }),
      svg('path', {
        class: 'plant-stalk',
        d: `M 160 ${bottom} V ${branches ? bottom - 45 - (branches - 1) * 56 : bottom - 18}`,
      }),
      ...visibleBranches,
      svg('path', { class: 'plant-pot', d: `M 134 ${bottom} H 186 L 180 ${bottom + 27} H 140 Z` }),
      svg('path', { class: 'plant-pot-rim', d: `M 131 ${bottom} H 189` }));
    // Show the whole plant, pot included, until it's so tall that the leaves would get too small. Then it scrolls.
    picture.style.maxWidth = `${Math.max(200, Math.round(320 * 320 / height))}px`;
    return picture;
  }

  // The same plant for the end of the day on Today, or null when there's nothing to show.
  TFU.gardenPicture = () => {
    const leaves = store.leafCount();
    if (!leaves || !store.getSettings().garden) return null;
    return h('a', { class: 'rest-garden', href: '#/garden' },
      h('span', { class: 'rest-plant' }, plant(leaves, Math.floor(leaves / leavesPerFlower))),
      h('span', null, 'See your garden'));
  };

  function completedDay(occurrence) {
    // The day it happened, even if it was marked later. A plan done early counts on the day it was done.
    const planned = occurrence.when?.date || occurrence.date;
    const marked = occurrence.doneAt ? dates.dateKey(new Date(occurrence.doneAt)) : planned;
    return marked < planned ? marked : planned;
  }

  function achievement(name, rule, occurrence) {
    const earned = occurrence ? `Earned ${fmt.day(completedDay(occurrence)).replace(/^(Today|Yesterday|Tomorrow)$/, (d) => d.toLowerCase())}` : 'Locked';
    // Brief: "Make the unlock rule visible before they try it and show the occasion that earned it afterwards."
    const occasion = occurrence ? (occurrence.flowerTitle || store.completedPlan(occurrence.id)?.action) : null;
    return h('li', { class: 'list-item garden-achievement' },
      h('div', null, h('strong', null, name), h('p', { class: 'small muted' }, rule),
        occasion ? h('p', { class: 'small garden-occasion' }, `With “${occasion}”`) : null),
      h('span', { class: occurrence ? 'small garden-earned' : 'small muted' }, earned));
  }

  let naming = false; // an open title dialog mustn't close because another tab saved something
  function flowerMemory(occurrence, snapshot) {
    const title = occurrence.flowerTitle;
    const name = title || snapshot.action;
    const editorId = `flower-${occurrence.id}`;
    const edit = h('input', {
      id: `title-${editorId}`, type: 'text', value: title || '', maxlength: 80,
      autocomplete: 'off', autofocus: true, placeholder: 'Rainy Sunday breakfast…',
      onInput() { TFU.dirty = true; },
    });
    const notice = h('p', { class: 'error', role: 'status' });
    const dialog = h('dialog', {
      class: 'edit-dialog', 'aria-labelledby': `heading-${editorId}`,
      onClose() {
        TFU.dirty = naming = false;
        TFU.refresh(); // catch up with anything another tab saved meanwhile
      },
    },
      h('h3', { id: `heading-${editorId}` }, title ? 'Edit flower title' : 'Name this flower'),
      h('form', {
        onSubmit(event) {
          event.preventDefault();
          // Nothing typed, nothing to save: another tab may have named it since.
          if (!TFU.dirty) return dialog.close();
          TFU.dirty = naming = false;
          if (!store.setFlowerTitle(occurrence.id, edit.value)) {
            TFU.dirty = naming = true;
            notice.textContent = 'This plan is no longer marked done';
            return;
          }
          document.getElementById(editorId)?.focus();
          TFU.toast(edit.value.trim() ? 'Flower title saved' : 'Flower title removed');
        },
      },
        h('label', { for: edit.id }, 'Private flower title'),
        edit,
        h('div', { class: 'actions' },
          h('button', { type: 'submit', class: 'btn primary small' }, 'Save title'),
          h('button', { type: 'button', class: 'btn quiet small', onClick() { dialog.close(); } }, 'Cancel')),
        notice));

    return h('li', { class: 'garden-memory' },
      h('div', { class: 'garden-memory-heading' },
        h('div', null, h('h3', null, name), h('p', { class: 'small muted' }, fmt.day(completedDay(occurrence)))),
        h('a', {
          class: 'btn small', href: `#/plans/new?repeat=${encodeURIComponent(occurrence.id)}`,
          'aria-label': `Do this again: ${name}`,
        }, 'Do this again')),
      h('button', {
        id: editorId, type: 'button', class: 'btn link small',
        onClick() {
          edit.value = title || '';
          notice.textContent = '';
          naming = true;
          dialog.showModal();
        },
      }, title ? 'Edit flower title' : 'Name this flower'),
      dialog);
  }

  TFU.registerView('garden', {
    live: () => !TFU.dirty && !naming,
    render(root) {
      naming = false;
      root.append(h('h1', null, 'Garden'));
      if (!store.getSettings().garden) {
        root.append(h('section', { class: 'card settings-card' },
          h('p', null, 'Your garden is hidden. You can show it again any time.'),
          h('div', { class: 'actions' },
            h('button', {
              id: 'show-garden', class: 'btn', type: 'button',
              onClick() {
                store.setSetting('garden', true);
                document.getElementById('garden-progress').focus();
              },
            }, 'Show garden'),
            h('a', { class: 'btn quiet', href: '#/review' }, 'Weekly review'))));
        return;
      }

      const leaves = store.leafCount();
      const flowers = Math.floor(leaves / leavesPerFlower);
      const progress = leaves % leavesPerFlower;
      const flowering = leaves > 0 && progress === 0;
      const finished = store.occurrences().filter((item) => item.status === 'done')
        .sort((a, b) => (a.doneAt || dates.parseKey(a.date).getTime()) - (b.doneAt || dates.parseKey(b.date).getTime())
          || a.id.localeCompare(b.id));
      const rhythm = store.rhythmEarned();
      const byId = new Map(finished.map((item) => [item.id, item]));
      const secondCup = finished.find((item) => {
        const source = byId.get(store.getPlan(item.planId)?.repeatOf);
        return source && completedDay(item) > completedDay(source);
      });
      // Back in Bloom (brief): complete a plan after a previously skipped occasion. Any later
      // completion counts, on any plan; no consecutive days. Undoing the skip relocks it.
      const occasionTime = (item) => {
        const plan = store.getPlan(item.planId);
        const day = item.when?.date || item.date;
        const time = item.when?.time || plan?.time || '00:00';
        return dates.at(day, time).getTime();
      };
      const skippedAt = store.occurrences().filter((item) => item.status === 'skipped').map(occasionTime);
      const firstSkip = skippedAt.length ? Math.min(...skippedAt) : Infinity;
      const backInBloom = finished.find((item) => (item.doneAt || occasionTime(item)) > firstSkip);
      const memories = finished
        .filter((item, index) => item.flowerTitle || (index + 1) % leavesPerFlower === 0)
        .reverse()
        // Newest first by the day shown. A forgotten plan can be marked days later.
        .sort((a, b) => completedDay(b).localeCompare(completedDay(a)))
        .filter((item) => store.completedPlan(item.id));
      const memoryRows = (from, to) => memories.slice(from, to).map((item) => flowerMemory(item, store.completedPlan(item.id)));
      const memoryList = h('ul', { class: 'card garden-memory-list' }, memoryRows(0, memoriesShown));
      const older = h('button', {
        class: 'btn', type: 'button', hidden: memories.length <= memoriesShown,
        onClick() {
          const from = memoriesShown;
          memoriesShown += memoryPage;
          memoryList.append(...memoryRows(from, memoriesShown));
          older.hidden = memories.length <= memoriesShown;
          memoryList.children[from].querySelector('button').focus();
        },
      }, 'Show older flowers');

      // Native append() would print a null child as the text "null", so filter the optional sections.
      root.append(...[
        h('section', { id: 'garden-progress', tabindex: -1, class: 'card garden-bed', 'aria-label': 'Garden progress' },
          h('div', { class: 'garden-tally' },
            h('p', { class: 'plan-sentence' }, !leaves ? 'Your first leaf is one kept plan away' : `${leaves} ${leaves === 1 ? 'leaf' : 'leaves'} and ${flowers} ${flowers === 1 ? 'flower' : 'flowers'}`),
            leaves ? null : h('p', { class: 'muted' }, 'Each plan you keep adds a leaf, and every fifth leaf opens a flower. Missing a plan takes nothing away.'),
            leaves ? null : store.plans().some((plan) => !plan.archived)
              ? h('a', { class: 'btn', href: '#/today' }, 'Go to Today')
              : h('a', { class: 'btn primary', href: '#/plans/new' }, 'Make a plan')),
          h('figure', { class: 'garden-window' },
            h('div', {
              class: 'garden-pane',
              tabindex: leaves > 30 ? 0 : null,
              role: leaves > 30 ? 'region' : null,
              'aria-label': leaves > 30 ? 'Garden window' : null,
            }, plant(leaves, flowers)),
            h('figcaption', null, flowering
              ? 'Five more completed plans will open another flower'
              : `${progress} of ${leavesPerFlower} leaves toward your ${flowers ? 'next' : 'first'} flower`))),
        memories.length ? h('section', { class: 'garden-memories', 'aria-labelledby': 'flower-memories' },
          h('h2', { id: 'flower-memories' }, 'Flower memories'),
          memoryList, older) : null,
        h('h2', null, 'Achievements'),
        h('ul', { class: 'card garden-achievements' },
          achievement('Made Time', 'Mark your first plan done', finished[0]),
          achievement('Plan B Bloom', 'Switch to Plan B and mark it done', finished.find((item) => item.usedPlanB)),
          achievement('Second Cup', 'Repeat a flower’s plan and complete it on a later day', secondCup),
          achievement('Back in Bloom', 'Complete a plan after skipping one', backInBloom),
          achievement('Found My Rhythm', 'Choose a change in a weekly review and try it on a plan', rhythm?.occurrence)),
        h('div', { class: 'actions' },
          h('a', { class: 'btn quiet', href: '#/review' }, 'Weekly review'),
          h('button', {
            class: 'btn quiet', type: 'button',
            onClick() {
              store.setSetting('garden', false);
              document.getElementById('show-garden').focus();
            },
          }, 'Hide garden'))].filter(Boolean));
    },
  });
})(window.TFU);
