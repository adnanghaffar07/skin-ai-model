// Brand-owned official sites that SELL directly (a price is on the page). See docs/STORES.md.
// Left out on purpose: drugstore brands whose sites have no prices or block automated access (CeraVe, Cetaphil, Aveeno, Neutrogena,
// La Roche-Posay, Eucerin, Vanicream, Avene) and big retailers whose terms forbid automated reading.
// This list needs the team lead's approval. Override with ALLOWED_DOMAINS (comma separated).
export const DEFAULT_DOMAINS = [
  'naturium.com', 'theordinary.com', 'paulaschoice.com', 'eltamd.com', 'goodmolecules.com', 'supergoop.com', 'glossier.com',
  'versedskin.com', 'firstaidbeauty.com', 'cosrx.com', 'kiehls.com', 'skinceuticals.com', 'drunkelephant.com', 'bluelizard.com', 'sunbum.com',
  'youthtothepeople.com', 'tatcha.com', 'herbivorebotanicals.com', 'summerfridays.com', 'byoma.com', 'beautyofjoseon.com',
  // Added for cleansers and eye care. Not yet checked against the live web: a site that blocks us is skipped automatically.
  'theinkeylist.com',
];
