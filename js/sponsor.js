// sponsor.js: one labelled ad on Today. Owner: Claude.
// Ads ship inside the app: no ad network, no tracking, no request until someone clicks. Today is the only
// place for them. Never add one to reminders, the countdown, the full-screen alert, reviews or check-ins.
//
// To sell a slot, add a line to TFU.sponsors. With no current ad, nothing is shown.
//   { name: 'Shop', text: 'One plain sentence.', url: 'https://example.com', from: '2027-02-01', until: '2027-02-14' }
// from and until are local dates and both count. Several current ads take turns by day.
(function (TFU) {
  'use strict';
  const { h } = TFU;

  TFU.sponsors = [];

  TFU.sponsorCard = () => {
    const today = TFU.dates.dateKey();
    const current = TFU.sponsors.filter((ad) => ad.url.startsWith('https://') && ad.from <= today && today <= ad.until);
    if (!current.length) return null;
    const ad = current[Math.floor(Date.parse(today) / 86_400_000) % current.length];
    return h('section', { class: 'sponsor', 'aria-label': 'Sponsored' },
      h('p', { class: 'small muted' }, 'Sponsored'),
      h('p', null, h('a', { href: ad.url, target: '_blank', rel: 'sponsored noopener noreferrer' }, ad.name)),
      h('p', { class: 'small' }, ad.text));
  };
})(window.TFU);
