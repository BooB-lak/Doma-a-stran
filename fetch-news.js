#!/usr/bin/env node
/**
 * fetch-news.js
 *
 * Teče na GitHub Actions (ali kjerkoli z Node 18+).
 * Prebere vse RSS vire, poišče slike in zapiše news.json.
 *
 * Ključna prednost pred brskalnikom:
 *  - Tukaj NI CORS omejitev, zato lahko beremo vire neposredno.
 *  - Sledimo preusmeritvam (Google News -> pravi članek),
 *    zato dobimo og:image tudi za Reuters.
 *  - Vse to se zgodi VNAPREJ, zato je stran ob odprtju takoj polna.
 */

const fs = require("fs");
const path = require("path");
const worldDays = require("./world-days.js");
const { activityDate, officialLatestPage, parseTimeline, metadataDue, newsState, selectFeedItems, translationText, articleImageFromHtml, reutersSectionUrls, reutersImagesFromIndex, isArticleUrl, articleKey, uniqueStories, orderedItems, withKnownMetadata, parseHomepage, articleMetadata, publicationDate, newest, hopPostsUrl, parseHopPosts, reutersSitemapUrl, reutersFeedUrls, reutersItems, reutersImageUrl, parseReutersSitemap } = require("./news-freshness.js");

const COUNT = 12;
const FALLBACK_AGE = 24 * 60 * 60 * 1000;
const OUT_FILE = process.env.NEWS_OUT || "news.json";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const SOURCES = [
  {
    id: "siol",
    name: "Siol.net",
    homepage: "https://siol.net/",
    feeds: ["https://siol.net/feeds/latest2"]
  },
  {
    id: "24ur",
    name: "24ur",
    homepage: "https://www.24ur.com/",
    feeds: ["https://www.24ur.com/rss"]
  },
  {
    id: "rtvslo",
    name: "RTV Slo",
    homepage: "https://www.rtvslo.si/",
    feeds: [
      "https://img.rtvslo.si/feeds/00.xml",
      "https://www.rtvslo.si/feeds/00.xml"
    ]
  },
  {
    id: "zurnal",
    name: "Žurnal",
    homepage: "https://www.zurnal24.si/",
    feeds: ["https://www.zurnal24.si/feeds/latest"]
  },
  {
    id: "hop",
    name: "HOP.si",
    homepage: "https://hop.si/"
  },
  {
    id: "reuters",
    name: "Reuters",
    homepage: "https://www.reuters.com/",
    translate: true,
    feeds: reutersFeedUrls
  },
  {
    id: "nyt",
    name: "New York Times",
    homepage: "https://www.nytimes.com/",
    translate: true,
    lang: "EN",
    /*
      CNN je bil odstranjen: svojih RSS virov ne vzdrzuje vec,
      stari naslovi vracajo clanke izpred let, prek Google News
      pa ni mogoce priti do slik.
      NYT ima delujoc, aktivno vzdrzevan vir s slikami v RSS-u.

      Ce bi kdaj raje nemski Bild, zadostuje zamenjava tega bloka:
        id:"bild", name:"Bild", homepage:"https://www.bild.de/",
        translate:true, lang:"DE",
        feeds:["https://www.bild.de/feed/alles.xml"]
      Prevajanje samodejno upostevata polje "lang".
    */
    feeds: [
      "https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml",
      "https://rss.nytimes.com/services/xml/rss/nyt/World.xml"
    ]
  },
  {
    id: "bbc",
    name: "BBC",
    homepage: "https://www.bbc.com/news",
    translate: true,
    feeds: [
      "https://feeds.bbci.co.uk/news/rss.xml",
      "https://news.google.com/rss/search?q=site%3Abbc.com%2Fnews&hl=en-GB&gl=GB&ceid=GB%3Aen"
    ]
  },
  {
    id: "aljazeera",
    name: "Al Jazeera",
    homepage: "https://www.aljazeera.com/",
    translate: true,
    lang: "EN",
    feeds: [
      "https://www.aljazeera.com/xml/rss/all.xml",
      "https://news.google.com/rss/search?q=site%3Aaljazeera.com&hl=en-US&gl=US&ceid=US%3Aen"
    ]
  },

  /*
    Dodatni evropski viri. Za vsakega je navedenih vec naslovov:
    ce prvi odpove ali je zastarel, gre samodejno na naslednjega.
    Polje "lang" pove prevajalniku izvorni jezik.
  */
  {
    id: "guardian",
    name: "The Guardian",
    homepage: "https://www.theguardian.com/",
    translate: true,
    lang: "EN",
    feeds: [
      "https://www.theguardian.com/tone/news/rss",
      "https://www.theguardian.com/world/rss",
      "https://www.theguardian.com/international/rss"
    ]
  },
  {
    id: "spiegel",
    name: "Der Spiegel",
    homepage: "https://www.spiegel.de/",
    translate: true,
    lang: "DE",
    feeds: [
      "https://www.spiegel.de/schlagzeilen/tops/index.rss",
      "https://www.spiegel.de/schlagzeilen/index.rss",
      "https://www.spiegel.de/international/index.rss"
    ]
  },
  {
    id: "bild",
    name: "Bild",
    homepage: "https://www.bild.de/",
    translate: true,
    lang: "DE",
    feeds: [
      "https://www.bild.de/feed/alles.xml",
      "https://openrss.org/www.bild.de",
      "https://news.google.com/rss/search?q=site%3Abild.de&hl=de&gl=DE&ceid=DE%3Ade"
    ]
  },
  {
    id: "krone",
    name: "Kronen Zeitung",
    homepage: "https://www.krone.at/",
    translate: true,
    lang: "DE",
    feeds: [
      "https://api.krone.at/v1/rss/rssfeed-google.xml?id=2311992",
      "https://openrss.org/www.krone.at",
      "https://news.google.com/rss/search?q=site%3Akrone.at&hl=de&gl=AT&ceid=AT%3Ade"
    ]
  },
  {
    id: "rainews",
    name: "RAI News",
    homepage: "https://www.rainews.it/",
    translate: true,
    lang: "IT",
    feeds: [
      "https://www.rainews.it/rss/tutti",
      "https://www.rainews.it/rss/mondo",
      "https://openrss.org/www.rainews.it",
      "https://news.google.com/rss/search?q=site%3Arainews.it&hl=it&gl=IT&ceid=IT%3Ait"
    ]
  },
  {
    id: "lemonde",
    name: "Le Monde",
    homepage: "https://www.lemonde.fr/",
    translate: true,
    lang: "FR",
    feeds: [
      "https://www.lemonde.fr/rss/une.xml",
      "https://www.lemonde.fr/international/rss_full.xml",
      "https://news.google.com/rss/search?q=site%3Alemonde.fr&hl=fr&gl=FR&ceid=FR%3Afr"
    ]
  },
  {
    id: "elpais",
    name: "El País",
    homepage: "https://elpais.com/",
    translate: true,
    lang: "ES",
    feeds: [
      "https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/portada",
      "https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/section/internacional/portada",
      "https://news.google.com/rss/search?q=site%3Aelpais.com&hl=es&gl=ES&ceid=ES%3Aes"
    ]
  }
];

/* ---------------- pomožne funkcije ---------------- */

function decodeEntities(s) {
  return String(s || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&");
}

function stripCdata(s) {
  return String(s || "")
    .replace(/^\s*<!\[CDATA\[/, "")
    .replace(/\]\]>\s*$/, "")
    .trim();
}

function tagText(block, names) {
  for (const name of names) {
    const rx = new RegExp(
      "<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)<\\/" + name + ">",
      "i"
    );
    const m = block.match(rx);
    if (m) {
      const v = decodeEntities(stripCdata(m[1])).replace(/\s+/g, " ").trim();
      if (v) return v;
    }
  }
  return "";
}

function absoluteUrl(value, base) {
  if (!value) return "";
  try {
    const u = new URL(String(value).trim(), base || undefined);
    if (u.protocol === "http:" || u.protocol === "https:") return u.href;
  } catch (_) {}
  return "";
}

function looksLikeImage(u) {
  const s = String(u || "").toLowerCase();
  if (/\.(?:jpe?g|png|webp|gif|avif)(?:[?#]|$)/i.test(s)) return true;
  return /(image|images|img|photo|photos|thumb|thumbnail|cdn|ichef|media)/i.test(s);
}

/*
  Slike, ki niso slika clanka, ampak logotip posrednika.
  Google News na svojih straneh ponuja og:image s svojim logotipom -
  brez tega filtra bi vsi clanki dobili isto Googlovo ikono.
  Vzorci so namenoma ozki: prejsnja razlicica je z "/default" in
  "/fallback" lahko zavrnila tudi povsem veljavne slike.
*/
function isRejectedImage(u) {
  if (u && !reutersImageUrl(u)) return true;
  const s = String(u || "").toLowerCase();
  return (
    /^https?:\/\/static\d*\.nyt\.com\/newsgraphics\/images\/icons\/defaultPromoCrop\.png(?:[?#]|$)/i.test(s) ||
    /news\.google\.com/.test(s) ||
    /\bgstatic\.com/.test(s) ||
    /lh\d+\.googleusercontent\.com/.test(s) ||
    /google\.com\/(?:images|logos)\//.test(s) ||
    /\/(?:google-?news|gnews)[-_.]/.test(s)
  );
}

async function get(url, timeoutMs = 20000, asText = true) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      redirect: "follow",
      cache: "no-store",
      signal: ctrl.signal,
      headers: {
        "User-Agent": UA,
        "Cache-Control": "no-cache",
        Accept:
          "application/rss+xml, application/xml, text/xml, text/html, */*",
        "Accept-Language": "en-US,en;q=0.9,sl;q=0.8"
      }
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return asText ? await res.text() : res;
  } finally {
    clearTimeout(timer);
  }
}

async function getPublisherDocument(url, source, timeout = 12000) {
  const checked = body => {
    if (/\/rss(?:[?#]|$)/.test(url) && !/<(?:rss|feed|channel)\b/i.test(body)) throw new Error('Vir ni vrnil RSS vsebine');
    return body;
  };
  try { return checked(await get(url, timeout)); }
  catch (error) {
    if (!['guardian', 'reuters'].includes(source.id)) throw error;
    const target = absoluteUrl(url);
    if (!target || new URL(target).hostname !== new URL(source.homepage).hostname) throw error;
    for (const proxy of ['https://api.allorigins.win/raw?url=', 'https://api.codetabs.com/v1/proxy/?quest=']) {
      try { return checked(await get(proxy + encodeURIComponent(target), 10000)); } catch {}
    }
    throw error;
  }
}

async function enrichReutersSections(source, items) {
  const sections = reutersSectionUrls(items);
  if (!sections.length) return;
  const results = await Promise.allSettled(sections.map(url => getPublisherDocument(url, source, 9000)));
  const images = new Map();
  for (const result of results) if (result.status === 'fulfilled') {
    for (const [key, image] of reutersImagesFromIndex(result.value, source, decodeEntities)) images.set(key, image);
  }
  for (const item of items) if (!item.image && images.has(articleKey(item))) item.image = images.get(articleKey(item));
}

/* ---------------- iskanje slik ---------------- */

function imageFromItemBlock(block, base, preferLargest = false) {
  // media:content / media:thumbnail / enclosure / image
  const attrRx =
    /<(?:media:)?(?:content|thumbnail|enclosure|image)\b[^>]*?\b(?:url|src|href)\s*=\s*["']([^"']+)["'][^>]*>/gi;
  let bestImage = "";
  let bestWidth = -1;
  let m;
  while ((m = attrRx.exec(block)) !== null) {
    const u = absoluteUrl(decodeEntities(m[1]), base);
    if (!u || !looksLikeImage(u) || isRejectedImage(u)) continue;
    if (!preferLargest) return u;

    // Guardian objavi več podpisanih velikosti iste slike. Uporabi celoten objavljeni URL.
    const width = Number(m[0].match(/\swidth\s*=\s*["'](\d+)["']/i)?.[1] || 0);
    if (width > bestWidth) {
      bestImage = u;
      bestWidth = width;
    }
  }
  if (bestImage) return bestImage;

  // <image><url>...</url></image>
  const inner = block.match(/<image\b[^>]*>[\s\S]*?<url>([\s\S]*?)<\/url>/i);
  if (inner) {
    const u = absoluteUrl(decodeEntities(stripCdata(inner[1])), base);
    if (u && !isRejectedImage(u)) return u;
  }

  // <img src> znotraj description / content:encoded
  const html =
    tagText(block, ["content:encoded"]) ||
    tagText(block, ["description"]) ||
    tagText(block, ["summary"]);
  for (const img of html.matchAll(/<img[^>]+src\s*=\s*["']([^"']+)["']/gi)) {
    const u = absoluteUrl(decodeEntities(img[1]), base);
    if (u && !isRejectedImage(u)) return u;
  }

  return "";
}

function imageFromArticleHtml(html, base) {
  const structured = articleImageFromHtml(html, base, decodeEntities);
  if (structured || new URL(base).hostname.endsWith("reuters.com")) return structured;
  const patterns = [
    /<meta[^>]+property\s*=\s*["']og:image:secure_url["'][^>]+content\s*=\s*["']([^"']+)["']/i,
    /<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]+property\s*=\s*["']og:image["']/i,
    /<meta[^>]+property\s*=\s*["']og:image["'][^>]+content\s*=\s*["']([^"']+)["']/i,
    /<meta[^>]+name\s*=\s*["']twitter:image["'][^>]+content\s*=\s*["']([^"']+)["']/i,
    /<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]+name\s*=\s*["']twitter:image["']/i,
    /<link[^>]+rel\s*=\s*["']image_src["'][^>]+href\s*=\s*["']([^"']+)["']/i
  ];
  for (const rx of patterns) {
    const m = html.match(rx);
    if (m) {
      const u = absoluteUrl(decodeEntities(m[1]), base);
      if (u && !isRejectedImage(u)) return u;
    }
  }

  /*
    Zadnja moznost: prva prava slika v clanku.
    Nekateri mediji og:image sploh ne postavijo. Izpuscamo ikone,
    logotipe, avatarje in sledilne piksle - te niso slika clanka.
  */
  const smeti = /(sprite|icon|logo|avatar|badge|placeholder|pixel|1x1|blank|spacer|share|social)/i;

  const imgRx = /<img\b[^>]*>/gi;
  let tag;
  while ((tag = imgRx.exec(html)) !== null) {
    const kos = tag[0];

    /* Nekateri nalozijo sliko sele naknadno, prek data- atributa. */
    const src = kos.match(
      /\b(?:data-srcset|data-src|data-original|srcset|src)\s*=\s*["']([^"']+)["']/i
    );
    if (!src) continue;

    /* Pri srcset vzamemo prvi naslov. */
    const prvi = src[1].split(",")[0].trim().split(/\s+/)[0];
    const u = absoluteUrl(decodeEntities(prvi), base);

    if (!u || isRejectedImage(u) || smeti.test(u)) continue;
    if (!looksLikeImage(u)) continue;

    /* Ce so navedene mere, zavrnemo ocitno majhne slicice. */
    const w = kos.match(/\bwidth\s*=\s*["']?(\d+)/i);
    const h = kos.match(/\bheight\s*=\s*["']?(\d+)/i);
    if (w && Number(w[1]) > 0 && Number(w[1]) < 200) continue;
    if (h && Number(h[1]) > 0 && Number(h[1]) < 120) continue;

    return u;
  }

  return "";
}

/* ---------------- razčlenjevanje vira ---------------- */

function cleanTitle(title, sourceName) {
  let t = String(title || "").replace(/\s+/g, " ").trim();
  const names = [sourceName, "Reuters", "CNN", "BBC", "Al Jazeera"].filter(Boolean);
  for (const n of names) {
    const esc = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    t = t.replace(new RegExp("\\s+[-–—]\\s*" + esc + "\\s*$", "i"), "").trim();
  }
  return t;
}

function parseFeed(xml, source) {
  let blocks = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  const isAtom = blocks.length === 0;
  if (isAtom) blocks = xml.match(/<entry\b[\s\S]*?<\/entry>/gi) || [];

  const items = [];

  for (const block of blocks) {
    let link = "";

    const hrefMatch = block.match(/<link\b[^>]*\bhref\s*=\s*["']([^"']+)["']/i);
    if (hrefMatch) link = decodeEntities(hrefMatch[1]);
    if (!link) link = tagText(block, ["link"]);
    if (!link) link = tagText(block, ["guid", "id"]);
    link = absoluteUrl(link, source.homepage);

    const title = cleanTitle(tagText(block, ["title"]), source.name);

    /*
      Google News ima obcasno vnos, katerega naslov je le ime vira.
      Po ciscenju ostane npr. "-" ali "CNN" - tak vnos zavrzemo.
    */
    if (!title || !link) continue;
    if (title.replace(/[^\p{L}\p{N}]/gu, "").length < 10) continue;

    const date = ["pubDate", "published", "dc:date", "date", "updated"]
      .map(name => publicationDate(tagText(block, [name])))
      .find(Boolean) || 0;

    items.push({
      title,
      link,
      image: imageFromItemBlock(block, link, source.id === "guardian"),
      guid: tagText(block, ["guid", "id"]),
      updatedAt: publicationDate(tagText(block, ["updated", "dc:modified", "dcterms:modified"])),
      sourceDate: date,
      date
    });
  }

  return items;
}

/* ---------------- prevajanje v slovenscino ---------------- */

/*
  Prevajamo SAMO nove naslove. Ze prevedene preberemo iz prejsnjega
  news.json in jih uporabimo znova. Brez tega bi ob prozitvi vsaki
  2 minuti prislo do ~17.000 prevodov na dan, kar noben brezplacen
  servis ne prenese. Tako jih je realno 100-200 na dan.
*/

function readPreviousTranslations() {
  const map = new Map();
  try {
    const target = path.resolve(process.cwd(), OUT_FILE);
    if (!fs.existsSync(target)) return map;

    const old = JSON.parse(fs.readFileSync(target, "utf8"));
    for (const items of [...Object.values(old.sources || {}), ...Object.values(old.homepages || {})]) {
      for (const item of items) {
        if (item && item.title && translationText(item.title, item.titleSl)) {
          map.set(item.title, item.titleSl);
        }
      }
    }
  } catch (_) {}
  return map;
}

/*
  Kakovost prevoda.

  Brezplacni Google brez kljuca je pri kratkih, telegrafskih naslovih
  slab - "cycling great" prevede kot "kolesarsko kolesarjenje".
  DeepL je za angleščino-slovenščino bistveno boljsi, zato ga
  uporabimo, ce je na voljo kljuc v okoljski spremenljivki DEEPL_KEY
  (v GitHubu se nastavi kot Secret). Brez kljuca vse deluje kot doslej.
*/
const DEEPL_KEY = (process.env.DEEPL_KEY || "").trim();

async function translateBatchDeepL(texts, sourceLang) {
  if (!DEEPL_KEY || !texts.length) return null;

  /* Kljuci brezplacnega paketa se koncajo na ":fx". */
  const host = DEEPL_KEY.endsWith(":fx")
    ? "https://api-free.deepl.com"
    : "https://api.deepl.com";

  const params = new URLSearchParams();
  for (const t of texts) params.append("text", t);
  params.append("source_lang", sourceLang || "EN");
  params.append("target_lang", "SL");
  /* Novinarski naslovi niso formalno pisanje. */
  params.append("formality", "prefer_less");

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);

  try {
    const res = await fetch(host + "/v2/translate", {
      method: "POST",
      signal: ctrl.signal,
      headers: {
        Authorization: "DeepL-Auth-Key " + DEEPL_KEY,
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": UA
      },
      body: params.toString()
    });

    if (!res.ok) throw new Error("HTTP " + res.status);

    const data = await res.json();
    if (!data || !Array.isArray(data.translations)) return null;

    return data.translations.map(t => String(t.text || "").trim());
  } finally {
    clearTimeout(timer);
  }
}

async function translateOne(text, lang = "EN") {
  /* 1) Google (neuraden naslov, brez kljuca) */
  try {
    const url =
      "https://translate.googleapis.com/translate_a/single" +
      "?client=gtx&sl=" + encodeURIComponent(lang.toLowerCase()) + "&tl=sl&dt=t&q=" +
      encodeURIComponent(text);
    const raw = await get(url, 12000);
    const data = JSON.parse(raw);
    if (Array.isArray(data) && Array.isArray(data[0])) {
      const out = data[0]
        .map(part => (part && part[0] ? part[0] : ""))
        .join("")
        .trim();
      if (translationText(text, out)) return translationText(text, out);
    }
  } catch (_) {}

  /* 2) MyMemory (rezerva, prav tako brez kljuca) */
  try {
    const url =
      "https://api.mymemory.translated.net/get?langpair=" + encodeURIComponent(lang.toLowerCase() + "|sl") + "&q=" +
      encodeURIComponent(text);
    const raw = await get(url, 12000);
    const data = JSON.parse(raw);
    const out = data && data.responseData && data.responseData.translatedText;
    if (Number(data.responseStatus) === 200 && translationText(text, out)) {
      return translationText(text, out);
    }
  } catch (_) {}

  return "";
}

async function translateItems(source, items, cache) {
  let reused = 0;

  /* Najprej iz pomnilnika - teh ni treba prevajati. */
  const todo = [];
  for (const item of items) {
    const known = translationText(item.title, cache.get(item.title)) || translationText(item.title, item.titleSl);
    if (!known) delete item.titleSl;
    if (known) {
      item.titleSl = known;
      reused++;
    } else {
      todo.push(item);
    }
  }

  let fresh = 0;
  let via = "";

  if (todo.length) {
    /* 1) DeepL v enem samem zahtevku za vse nove naslove. */
    try {
      const out = await translateBatchDeepL(
        todo.map(x => x.title),
        source.lang
      );
      if (out && out.length === todo.length) {
        todo.forEach((item, i) => {
          const t = translationText(item.title, out[i]);
          if (t && t !== item.title) {
            item.titleSl = t;
            cache.set(item.title, t);
            fresh++;
          }
        });
        via = " (DeepL)";
      }
    } catch (err) {
      console.log(`    DeepL ni uspel: ${err.message} - uporabljam rezervo`);
    }

    let next=0;
    async function worker(){
      while(next<todo.length){
        const item=todo[next++];
        if(item.titleSl) continue;
        const translated=await translateOne(item.title,source.lang||"EN");
        if(translated){item.titleSl=translated;cache.set(item.title,translated);fresh++;if(!via)via=" (Google / rezerva)";}
      }
    }
    await Promise.all([worker(),worker(),worker()]);
  }

  const missing = items.filter(x => !x.titleSl).length;
  console.log(
    `    prevod${via}: ${fresh} novih, ${reused} iz pomnilnika` +
      (missing ? `, ${missing} neuspesnih` : "")
  );
}

/* ---------------- na danasnji dan ---------------- */

/*
  Vir: dnevna stran slovenske Wikipedije, npr. "27. julij".
  Prednost pred Wikimedijinim onthisday API-jem: ta podpira le nekaj
  jezikov, slovenscine ne. Dnevna stran pa je ze v slovenscini in
  po naravi vsebuje vec slovenskih dogodkov.
*/

const SL_MESECI = [
  "januar", "februar", "marec", "april", "maj", "junij",
  "julij", "avgust", "september", "oktober", "november", "december"
];

/* Kljucne besede, po katerih slovenske dogodke potisnemo naprej. */
const SL_KLJUCNE = /(sloven|ljubljan|maribor|celje|kranj|koper|ptuj|novo mesto|velenje|jugoslavij|prešern|trubar|plečnik|cankar|triglav|primorsk|štajersk|gorenjsk|dolenjsk|prekmurj|korošk|istr|soč|posoč|bled|piran|obala)/i;

function cleanWikitext(input) {
  let t = String(input || "");

  t = t.replace(/<ref[^>]*\/>/gi, "");
  t = t.replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, "");
  t = t.replace(/<!--[\s\S]*?-->/g, "");

  /* Predloge lahko gnezdijo - odstranjujemo od znotraj navzven. */
  for (let i = 0; i < 5; i++) {
    const before = t;
    t = t.replace(/\{\{[^{}]*\}\}/g, "");
    if (t === before) break;
  }

  t = t.replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, "$1");
  t = t.replace(/\[\[([^\]]*)\]\]/g, "$1");
  t = t.replace(/\[https?:\/\/\S+\s+([^\]]*)\]/g, "$1");
  t = t.replace(/'''/g, "").replace(/''/g, "");
  t = t.replace(/<[^>]+>/g, "");
  t = t.replace(/&nbsp;/g, " ");
  t = t.replace(/&amp;/g, "&");
  t = t.replace(/\s+/g, " ").trim();

  return t;
}

function extractWikiSection(wikitext, names) {
  const lines = String(wikitext || "").split("\n");
  const out = [];
  let inside = false;

  for (const line of lines) {
    const heading = line.match(/^\s*(={2,})\s*(.+?)\s*\1\s*$/);
    if (heading) {
      const title = cleanWikitext(heading[2]).toLowerCase();
      inside = names.some(n => title === n || title.startsWith(n));
      continue;
    }
    if (inside) out.push(line);
  }

  return out;
}

function parseWikiEvents(lines, type) {
  const items = [];

  for (const raw of lines) {
    if (!/^\s*\*/.test(raw)) continue;

    const line = cleanWikitext(raw.replace(/^\s*\*+\s*/, ""));
    if (!line) continue;

    /* Oblika: "1214 – opis"  ali  "44 pr. n. št. – opis" */
    const m = line.match(
      /^(\d{1,4}\s*(?:pr\.\s*n\.\s*št\.)?)\s*[–—-]\s*(.+)$/
    );
    if (!m) continue;

    const year = m[1].replace(/\s+/g, " ").trim();
    let text = m[2].trim();
    if (text.length < 8) continue;

    text = text.charAt(0).toUpperCase() + text.slice(1);
    items.push({ year, text, type });
  }

  return items;
}

async function loadOnThisDay(previous) {
  const now = new Date();
  const dayKey =
    String(now.getDate()).padStart(2, "0") +
    "." +
    String(now.getMonth() + 1).padStart(2, "0");

  /* Vsebina se spremeni enkrat na dan - prejsnjo uporabimo znova. */
  if (
    previous &&
    previous.date === dayKey &&
    Array.isArray(previous.items) &&
    previous.items.length
  ) {
    console.log(`  · Na današnji dan: iz pomnilnika (${previous.items.length})`);
    return previous;
  }

  const pageTitle = `${now.getDate()}._${SL_MESECI[now.getMonth()]}`;
  const url =
    "https://sl.wikipedia.org/w/api.php?action=parse&format=json" +
    "&formatversion=2&redirects=1&prop=wikitext&page=" +
    encodeURIComponent(pageTitle);

  try {
    const raw = await get(url, 20000);
    const data = JSON.parse(raw);
    const wikitext = data && data.parse && data.parse.wikitext;
    if (!wikitext) throw new Error("stran brez vsebine");

    const events = parseWikiEvents(
      extractWikiSection(wikitext, ["dogodki"]),
      "dogodek"
    );
    const births = parseWikiEvents(
      extractWikiSection(wikitext, ["rojstva"]),
      "rojstvo"
    );
    const deaths = parseWikiEvents(
      extractWikiSection(wikitext, ["smrti"]),
      "smrt"
    );

    /*
      Slovenski dogodki gredo naprej, znotraj skupine pa novejsi
      pred starejse - ti so obicajno bolj prepoznavni.
    */
    const rank = it => (SL_KLJUCNE.test(it.text) ? 0 : 1);
    const yearNum = it => {
      const n = parseInt(it.year, 10);
      return /pr\./i.test(it.year) ? -n : n;
    };

    const ordered = [...events, ...births, ...deaths].sort((a, b) => {
      const r = rank(a) - rank(b);
      if (r !== 0) return r;
      const typeOrder = { dogodek: 0, rojstvo: 1, smrt: 2 };
      const t = typeOrder[a.type] - typeOrder[b.type];
      if (t !== 0) return t;
      return yearNum(b) - yearNum(a);
    });

    /* Vzamemo VSE zapise z dnevne strani, ne le prvih nekaj. */
    const items = ordered;
    const slCount = items.filter(x => SL_KLJUCNE.test(x.text)).length;

    console.log(
      `  ✓ Na današnji dan: ${items.length} zapisov iz "${pageTitle.replace("_", " ")}"` +
        ` (slovenskih: ${slCount})`
    );

    return {
      date: dayKey,
      pageUrl: "https://sl.wikipedia.org/wiki/" + encodeURIComponent(pageTitle),
      items
    };
  } catch (err) {
    console.log(`  ✗ Na današnji dan: ${err.message}`);
    return previous && previous.items ? previous : { date: dayKey, items: [] };
  }
}

/* ---------------- prazniki in svetovni dnevi ---------------- */

/*
  Slovenski prazniki so dolocheni z zakonom in se ne spreminjajo,
  zato so tukaj zapisani neposredno - to je zanesljiveje od strganja
  spletne strani. Preverjeno po gov.si in Wikipediji:
  21 praznicnih dni, 15 dela prostih, 6 delovnih.

  vrsta:
    "prost"  - drzavni praznik in dela prost dan
    "delovni"- drzavni praznik, ki NI dela prost
    "verski" - verski praznik z dela prostim dnem (ni drzavni praznik)
*/
const SI_PRAZNIKI_FIKSNI = [
  { md: "01-01", ime: "novo leto", vrsta: "prost" },
  { md: "01-02", ime: "novo leto", vrsta: "prost" },
  { md: "02-08", ime: "Prešernov dan, slovenski kulturni praznik", vrsta: "prost" },
  { md: "04-27", ime: "dan upora proti okupatorju", vrsta: "prost" },
  { md: "05-01", ime: "praznik dela", vrsta: "prost" },
  { md: "05-02", ime: "praznik dela", vrsta: "prost" },
  { md: "06-08", ime: "dan Primoža Trubarja", vrsta: "delovni" },
  { md: "06-25", ime: "dan državnosti", vrsta: "prost" },
  { md: "08-15", ime: "Marijino vnebovzetje", vrsta: "verski" },
  { md: "08-17", ime: "dan združitve prekmurskih Slovencev z matičnim narodom", vrsta: "delovni" },
  { md: "09-15", ime: "dan vrnitve Primorske k matični domovini", vrsta: "delovni" },
  { md: "09-23", ime: "dan slovenskega športa", vrsta: "delovni" },
  { md: "10-25", ime: "dan suverenosti", vrsta: "delovni" },
  { md: "10-31", ime: "dan reformacije", vrsta: "prost" },
  { md: "11-01", ime: "dan spomina na mrtve", vrsta: "prost" },
  { md: "11-23", ime: "dan Rudolfa Maistra", vrsta: "delovni" },
  { md: "12-25", ime: "božič", vrsta: "verski" },
  { md: "12-26", ime: "dan samostojnosti in enotnosti", vrsta: "prost" }
];

/* Velika noc po gregorijanskem izracunu (Meeus/Butcher). */
function velikaNoc(leto) {
  const a = leto % 19;
  const b = Math.floor(leto / 100);
  const c = leto % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mesec = Math.floor((h + l - 7 * m + 114) / 31);
  const dan = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(leto, mesec - 1, dan);
}

function mdKljuc(d) {
  return String(d.getMonth() + 1).padStart(2, "0") + "-" +
         String(d.getDate()).padStart(2, "0");
}

/* Premicni prazniki za doloceno leto. */
function premicniPrazniki(leto) {
  const vn = velikaNoc(leto);

  const ponedeljek = new Date(vn);
  ponedeljek.setDate(vn.getDate() + 1);

  /* Binkosti so 49 dni po veliki noci. */
  const binkosti = new Date(vn);
  binkosti.setDate(vn.getDate() + 49);

  return [
    { md: mdKljuc(vn), ime: "velikonočna nedelja", vrsta: "verski" },
    { md: mdKljuc(ponedeljek), ime: "velikonočni ponedeljek", vrsta: "verski" },
    { md: mdKljuc(binkosti), ime: "binkoštna nedelja", vrsta: "verski" }
  ];
}

function prazinikiZaLeto(leto) {
  return [...SI_PRAZNIKI_FIKSNI, ...premicniPrazniki(leto)];
}


const SL_DNEVI_IME = ["nedelja", "ponedeljek", "torek", "sreda",
                      "četrtek", "petek", "sobota"];

function loadTriDni() {
  const zdaj = new Date();
  const days = Array.from({ length: 3 }, (_, offset) => {
    const d = new Date(zdaj);
    d.setDate(zdaj.getDate() + offset);

    const datum = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const praznik = prazinikiZaLeto(d.getFullYear()).find(p => p.md === mdKljuc(d)) || null;
    return {
      dan: d.getDate(),
      mesec: d.getMonth() + 1,
      mesecIme: SL_MESECI[d.getMonth()],
      danIme: SL_DNEVI_IME[d.getDay()],
      praznik: praznik ? { ime: praznik.ime, vrsta: praznik.vrsta } : null,
      svetovni: worldDays.forDate(datum).map(ime => ({
        ime,
        url: "https://sl.wikipedia.org/wiki/Seznam_praznikov_z_oznako_Svetovni_dan"
      }))
    };
  });
  return { date: mdKljuc(zdaj), days };
}

/* ---------------- glavni tok ---------------- */

async function loadFeeds(source, feeds) {
  const results = await Promise.allSettled(feeds.map(async feed => {
    let items = parseFeed(await getPublisherDocument(feed, source), source);
    if (source.id === "reuters") items = reutersItems(items);
    console.log(`  ${source.name}: ${newest(items, Date.now(), COUNT).length} objav iz ${feed}`);
    return items;
  }));
  const groups = results.map((result, index) => {
    if (result.status === "fulfilled") return result.value;
    console.log(`  ${source.name}: ${feeds[index]} -> ${result.reason.message}`);
    return [];
  });
  return selectFeedItems(groups, Date.now(), COUNT);
}

async function loadReutersSource(source) {
  // Posredniški RSS doda fotografije neposrednim URL-jem iz Reutersovega seznama.
  const results = await Promise.allSettled([
    get(reutersSitemapUrl, 12000).then(xml => parseReutersSitemap(xml, decodeEntities)),
    loadFeeds(source, source.feeds)
  ]);
  const items = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
  const latest = newest(reutersItems(items), Date.now(), COUNT);
  if (!latest.length) throw new Error('Reuters trenutno ni vrnil neposrednih člankov');
  return latest;
}

async function loadSource(source) {
  if (source.id === "reuters") return loadReutersSource(source);
  if (source.id === "hop") {
    const posts = parseHopPosts(JSON.parse(await get(hopPostsUrl)), decodeEntities);
    const items = newest(posts, Date.now(), COUNT);
    if (!items.length) throw new Error("HOP.si ni vrnil preverljivih objav");
    return items;
  }

  const aggregators = source.feeds.filter(feed => ["news.google.com", "openrss.org"].includes(new URL(feed).hostname));
  const publisherFeeds = source.feeds.filter(feed => !aggregators.includes(feed));
  const fallbackAge = FALLBACK_AGE;
  let published = await loadFeeds(source, publisherFeeds);
  if (source.id === "nyt") {
    const images = new Map(published.filter(item => item.image).map(item => [item.link, item.image]));
    published = published.map(item => item.image ? item : { ...item, image: images.get(item.link) || "" });
  }
  let items = newest(published, Date.now(), COUNT);
  if (items.length < COUNT || Date.now() - items[0].date > fallbackAge) {
    for (const feed of aggregators) {
      const fallback = await loadFeeds(source, [feed]);
      items = selectFeedItems([items, fallback], Date.now(), COUNT);
      if (items.length === COUNT && Date.now() - items[0].date <= fallbackAge) break;
    }
  }
  if (!items.length) throw new Error("ni preverljivih objav");
  return items;
}

async function enrichImages(source, items) {
  /*
    Tudi pri nerazresenih Google News povezavah slike POSKUSIMO
    poiskati. Ce zahtevek pristane na pravem clanku, dobimo sliko;
    ce pristane na Googlu, jo zavrne isRejectedImage. Prej sem te
    povezave preskakoval in Reuters je zato ostal brez slik.
  */
  if (source.id === "reuters") await enrichReutersSections(source, items);
  const missing = items.filter(item=>metadataDue(item)).slice(0,COUNT);
  if (!missing.length) return;

  let i = 0;
  async function worker() {
    while (i < missing.length) {
      const item = missing[i++];
      item.metadataAttemptedAt=Date.now();
      try {
        const html = await getPublisherDocument(item.link, source, 7000);
        const img = imageFromArticleHtml(html, item.link);
        if (img && !item.image) item.image = img;
        const metadata = articleMetadata(html, item.link, decodeEntities);
        if (metadata.canonicalUrl && isArticleUrl(metadata.canonicalUrl, source)) item.canonicalUrl = metadata.canonicalUrl;
        if (metadata.date && metadata.date <= Date.now()+300000) { const sourceDate=item.sourceDate||item.date;item.date=metadata.date;item.publishedAt=metadata.date;if(!metadata.updatedAt&&sourceDate>metadata.date+60000)item.timelineAt=Math.max(item.timelineAt||0,sourceDate); }
        if (metadata.updatedAt && metadata.updatedAt <= Date.now()+300000) item.updatedAt = metadata.updatedAt;
      } catch (_) {}
    }
  }
  await Promise.all([worker(), worker(), worker()]);

  const withImg = items.filter(x => x.image).length;
  console.log(`    slike: ${withImg}/${items.length} razrešenih`);
}

/*
  Google News povezavo razresimo v pravi naslov clanka.
  Dve poti:
   1) preusmeritev HTTP (deluje pri starejsih povezavah)
   2) dekodiranje - v naslovu "/articles/CBMi..." je base64 blok,
      v katerem je pravi naslov pogosto berljiv kot navaden niz
*/
function decodeGoogleNewsUrl(link) {
  const m = String(link).match(/\/articles\/([A-Za-z0-9_-]+)/);
  if (!m) return "";

  try {
    let b64 = m[1].replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const raw = Buffer.from(b64, "base64").toString("latin1");
    const found = raw.match(/https?:\/\/[^\x00-\x20"'\\<>]+/);
    if (found) {
      const u = absoluteUrl(found[0]);
      if (u && !/news\.google\.com/i.test(u)) return u;
    }
  } catch (_) {}

  return "";
}

async function resolveGoogleLinks(items) {
  const google = items.filter(x => /news\.google\.com/i.test(x.link));
  if (!google.length) return;

  let resolved = 0;

  for (const item of google) {
    /* 1) preusmeritev */
    try {
      const res = await get(item.link, 18000, false);
      if (res.url && !/news\.google\.com/i.test(res.url)) {
        item.link = res.url;
        resolved++;
        continue;
      }
    } catch (_) {}

    /* 2) dekodiranje naslova */
    const decoded = decodeGoogleNewsUrl(item.link);
    if (decoded) {
      item.link = decoded;
      resolved++;
    }
  }

  console.log(
    `    povezave: ${resolved}/${google.length} razrešenih iz Google News`
  );
}

function readPreviousFile() {
  try {
    const target = path.resolve(process.cwd(), OUT_FILE);
    if (!fs.existsSync(target)) return null;
    return JSON.parse(fs.readFileSync(target, "utf8"));
  } catch (_) {
    return null;
  }
}

async function collectSource(source, previousFile, translationCache, out) {
  const now=Date.now();
  const prior=previousFile?.sources?.[source.id]||[];
  const known=[...prior,...(previousFile?.homepages?.[source.id]||[]),...(previousFile?.articleInfo?.[source.id]||[])];
  const previousItems=newest(source.id==='reuters'?reutersItems(prior):prior,now,COUNT);
  const latestPage=officialLatestPage(source,now);
  const homeRequest=getPublisherDocument(source.homepage,source,12000);
  const [feedResult,homeResult,listResult]=await Promise.allSettled([loadSource(source),homeRequest,latestPage===source.homepage?homeRequest:getPublisherDocument(latestPage,source,12000)]);
  let feedItems=[],homepage=[],timeline=[];
  if(feedResult.status==='fulfilled'){
    feedItems=feedResult.value;await resolveGoogleLinks(feedItems);feedItems=withKnownMetadata(feedItems,known);
  }else console.log('  '+source.name+': '+feedResult.reason.message);
  if(homeResult.status==='fulfilled'){
    homepage=parseHomepage(homeResult.value,source,decodeEntities,[...feedItems,...known]);
    homepage=withKnownMetadata(homepage,parseTimeline(homeResult.value,source,decodeEntities,[...feedItems,...known],COUNT*2));
  }
  if(listResult.status==='fulfilled')timeline=parseTimeline(listResult.value,source,decodeEntities,[...feedItems,...known],source.id==='reuters'?COUNT*4:COUNT*2);
  // Current publisher lists take headline priority; metadata lookups are capped per run.
  const combined=uniqueStories([...timeline,...feedItems,...homepage]);
  await enrichImages(source,combined);
  if(!out.articleInfo)out.articleInfo={};
  out.articleInfo[source.id]=uniqueStories([...combined,...known]).filter(item=>item.metadataAttemptedAt||item.publishedAt).slice(0,64);
  timeline=withKnownMetadata(timeline,combined);
  feedItems=withKnownMetadata(feedItems,combined);
  homepage=orderedItems(withKnownMetadata(homepage,combined),Date.now(),COUNT);
  const liveItems=newest(timeline,Date.now(),COUNT);
  const feedSuccess=feedResult.status==='fulfilled';
  const listSuccess=liveItems.length>0;
  let latest=feedSuccess||listSuccess?selectFeedItems([liveItems,feedItems],Date.now(),COUNT):previousItems;
  let success=feedSuccess||listSuccess;
  const homeLatest=newest(homepage,Date.now(),COUNT);
  if((!success||newsState(latest).stale)&&newsState(homeLatest).latestDate>newsState(latest).latestDate){latest=homeLatest;success=true;}
  if(source.translate){
    const titles=[...new Map([...latest,...homepage].map(item=>[item.title,item])).values()];
    await translateItems(source,titles,translationCache);
    for(const item of [...latest,...homepage]){const text=translationText(item.title,translationCache.get(item.title));if(text)item.titleSl=text;}
  }
  const finishedAt=new Date().toISOString(),health=newsState(latest);
  const newestPublication=Math.max(0,...latest.map(item=>item.publishedAt||0));
  out.homepages[source.id]=homepage;
  out.sourceStatus[source.id]={checkedAt:success?finishedAt:previousFile?.sourceStatus?.[source.id]?.checkedAt||null,lastAttemptAt:finishedAt,success,stale:health.stale,latestPublishedAt:newestPublication?new Date(newestPublication).toISOString():null,latestActivityAt:health.latestDate?new Date(health.latestDate).toISOString():null,latestFrom:listSuccess?'official-list':feedSuccess?'rss':success?'homepage':'cache',feedSuccess,officialListSuccess:listSuccess,officialListUrl:latestPage,error:success?(health.stale?'Vir je vrnil stare objave.':null):String(feedResult.reason?.message||'Vir ni dosegljiv.'),homepageCheckedAt:homepage.length?finishedAt:null,homepageSuccess:homepage.length>0};
  return [source.id,latest];
}


async function main(sources = SOURCES) {
  console.log("Zbiram novice ...\n");

  const previousFile = readPreviousFile();

  /* Prevode iz prejsnjega zagona preberemo, preden datoteko prepisemo. */
  const translationCache = readPreviousTranslations();
  if (translationCache.size) {
    console.log(`(v pomnilniku ${translationCache.size} prevodov)\n`);
  }

  const out = { schemaVersion: 24, generatedAt: "", sources: {}, homepages: {}, sourceStatus: {} };

  const collect = source => collectSource(source, previousFile, translationCache, out);

  // Omejimo vzporednost, da posamezen počasen RSS ne zadrži vseh vrstic.
  for (let index = 0; index < sources.length; index += 5) {
    const group = sources.slice(index, index + 5);
    Object.assign(out.sources, Object.fromEntries(await Promise.all(group.map(collect))));
  }

  out.onThisDay = await loadOnThisDay(
    previousFile ? previousFile.onThisDay : null
  );

  out.threeDays = loadTriDni();
  out.generatedAt = new Date().toISOString();

  const target = path.resolve(process.cwd(), OUT_FILE);
  fs.writeFileSync(target, JSON.stringify(out, null, 1), "utf8");

  const all = Object.values(out.sources).flat();
  const total = all.length;
  const withImg = all.filter(x => x.image).length;
  const withSl = all.filter(x => x.titleSl).length;
  const needSl = SOURCES.filter(s => s.translate)
    .reduce((sum, s) => sum + (out.sources[s.id] || []).length, 0);

  console.log(`\nZapisano: ${target}`);
  console.log(`Skupaj novic: ${total}, s sliko: ${withImg}`);
  console.log(`Prevedenih naslovov: ${withSl}/${needSl}`);
  console.log(`Na današnji dan: ${(out.onThisDay.items || []).length} zapisov`);
}

module.exports = { translateOne, translateItems, imageFromArticleHtml, enrichImages, getPublisherDocument, main, SOURCES, parseFeed, loadSource, collectSource, decodeEntities };
if (require.main === module) main().catch(err => {
  console.error("Napaka:", err);
  process.exit(1);
});

