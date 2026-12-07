// Rhyme helper for the lyrics: finds words that rhyme with the end of a line.
// Works offline from a built-in word list plus the words already in your lyrics;
// "More rhymes online" asks Datamuse (a free rhyme dictionary) for that one word.

// common song / rap words (offline suggestions)
const WORDS = `
day way say play stay pay away today okay display delay pray gray weigh weight eight late great wait state straight fate gate plate date hate
make take shake break mistake fake wake ache snake stake lake cake sake awake
night light right fight tight sight flight bright might write white bite height kite polite tonight delight ignite despite invite quite
time mind find kind blind behind sign line fine shine mine wine design divine grind climb rhyme prime line
fly high sky why try cry lie die eye goodbye buy guy denied alive ride side wide pride inside outside tide
go know show flow slow grow glow low below though road home phone alone stone zone bone throne known own shown
love above enough of dove glove rough tough stuff
heart start apart part smart art dark spark mark park hard guard card
real feel deal steal heal still kill skill will chill thrill until build
me free see be key tree sea three agree believe leave grieve need speed feed bleed read lead seed freedom
money funny honey sunny
dream team scream seem stream extreme supreme beam steam
cold gold old told hold bold soul roll whole control goal role
fire higher desire liar tired wire inspire empire
down town crown around sound ground found now how loud proud crowd cloud
pain rain chain gain lane plain brain train remain again same game name flame shame fame came frame blame claim aim
fall all call wall small tall ball crawl stall
run sun one done gun fun none son won begun
back black track stack pack attack lack crack fact act
cash flash fast last past blast mask ask
dance chance glance romance stance
cool school rule fool pool tool through true you new blue do who crew view too
up cup stuck luck truck
life wife knife strife
lost cost boss toss cross across
grind shine
city pity pretty
baby maybe lately crazy lazy daily
forever never ever together whatever clever
heaven seven eleven
million billion
hustle muscle struggle trouble double bubble
hurt work first worst word world girl
best rest test chest west stressed blessed pressed less mess yes
end friend trend spend bend send pretend depend
fear near here clear year tear dear career
war more door floor before for sure store core four
eyes skies rise lies size wise prize surprise disguise goodbyes
gone on strong long song wrong belong along
weekend
`.split(/\s+/).filter(Boolean);

// irregular spellings (key = the last vowel sound + what follows it)
const IRREG = {
  love: 'uv', above: 'uv', dove: 'uv', glove: 'uv', of: 'uv', come: 'um', some: 'um', done: 'un', none: 'un', one: 'un', won: 'un', son: 'un', begun: 'un',
  gone: 'on', move: 'Uv', prove: 'Uv', lose: 'Uz', whose: 'Uz', give: 'iv', live: 'iv', have: 'av', are: 'ar', were: 'er',
  great: 'At', break: 'Ak', steak: 'Ak', eye: 'I', key: 'E', they: 'A', hey: 'A', obey: 'A', grey: 'A',
  down: 'Wn', town: 'Wn', crown: 'Wn', brown: 'Wn', clown: 'Wn', frown: 'Wn', drown: 'Wn', gown: 'Wn',
  now: 'W', how: 'W', cow: 'W', wow: 'W', allow: 'W', heart: 'art', heard: 'erd', word: 'erd', world: 'erld', work: 'erk', girl: 'erl',
  you: 'U', do: 'U', who: 'U', to: 'U', two: 'U', too: 'U', through: 'U', enough: 'uf', rough: 'uf', tough: 'uf',
  said: 'ed', again: 'en', been: 'in', friend: 'end', head: 'ed', dead: 'ed', bread: 'ed', eight: 'At', weight: 'At', weigh: 'A', height: 'It',
  four: 'or', door: 'or', floor: 'or', your: 'or', pour: 'or', sure: 'or', here: 'Er', there: 'Ar', where: 'Ar', wear: 'Ar', bear: 'Ar',
  buy: 'I', guy: 'I', rhyme: 'Im', climb: 'Im', wind: 'ind', could: 'ud', would: 'ud', should: 'ud', what: 'ut', was: 'uz', ocean: 'un',
};
const clean = (w) => w.toLowerCase().replace(/[^a-z']/g, '').replace(/'/g, '');

// how the end of a word sounds, roughly: "night" and "bite" match, "money" and "honey" too.
// Vowel sounds become one letter each: A (day) E (see) I (high) O (go) U (blue) W (now)
export function rhymeKey(word) {
  let w = clean(word);
  if (!w) return '';
  if (w.length > 3) w = w.replace(/ies$/, 'y').replace(/([^su])s$/, '$1');
  if (IRREG[w]) return IRREG[w];
  w = w
    .replace(/ck/g, 'k').replace(/ph/g, 'f')
    .replace(/igh/g, 'I')
    .replace(/ied$/, 'Id')
    .replace(/i(ld|nd)$/, 'I$1')
    .replace(/ie$/, 'I')
    .replace(/([aeiou])([bcdfgklmnprstvz])e$/, (m, v, c) => `${({ a: 'A', e: 'E', i: 'I', o: 'O', u: 'U' })[v]}${c}`)
    .replace(/(ee|ea|ie)/g, 'E')
    .replace(/(ai|ay|ei)/g, 'A')
    .replace(/ey$/, w.length > 4 ? 'E' : 'A')
    .replace(/(oa|oe$|ow$|ow(?=[nl]))/g, 'O')
    .replace(/(oo|ew|ue)/g, 'U')
    .replace(/ou(?=[ndt])/g, 'W')
    .replace(/([^aeiouAEIOUW])y$/, (m, c, at, all) => (/[aeiouAEIOUW]/.test(all.slice(0, at + 1)) ? `${c}E` : `${c}I`))
    .replace(/([^aeiouAEIOUW])o$/, '$1O')
    .replace(/^([^aeiouAEIOUW]+)e$/, '$1E');
  const m = w.match(/[aeiouAEIOUW]+[^aeiouAEIOUW]*$/);
  return m ? m[0] : w;
}
const vowelOf = (key) => (key.match(/^[aeiouAEIOUW]+/) || [''])[0];

// offline rhymes: perfect first, then near (same vowel sound); words from your own lyrics first
export function rhymesFor(word, extra = []) {
  const w = clean(word);
  const key = rhymeKey(w);
  if (!key) return { perfect: [], near: [] };
  const STOP = new Set(['the', 'and', 'but', 'for', 'with', 'this', 'that', 'from', 'into', 'are', 'was', 'its', 'our', 'his', 'her', 'she', 'they', 'them', 'than', 'then', 'just', 'like']);
  const pool = [...new Set([...extra.map(clean).filter((x) => x.length > 2 && !STOP.has(x)), ...WORDS])].filter((x) => x.length > 1 && x !== w);
  const perfect = [];
  const near = [];
  for (const x of pool) {
    const k = rhymeKey(x);
    if (k === key) perfect.push(x);
    else if (vowelOf(k) && vowelOf(k) === vowelOf(key) && near.length < 24) near.push(x);
  }
  return { perfect: perfect.slice(0, 40), near };
}

// more (and better) rhymes from Datamuse; only the one word is sent
export async function rhymesOnline(word) {
  const w = clean(word);
  if (!w) return { perfect: [], near: [] };
  const get = async (rel) => {
    const r = await fetch(`https://api.datamuse.com/words?${rel}=${encodeURIComponent(w)}&max=40`, { credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!r.ok) throw new Error('Rhymes are not available right now.');
    return (await r.json()).map((x) => x.word).filter((x) => /^[a-z' -]+$/i.test(x));
  };
  const [perfect, near] = await Promise.all([get('rel_rhy'), get('rel_nry')]);
  return { perfect, near: near.filter((x) => !perfect.includes(x)).slice(0, 24) };
}
