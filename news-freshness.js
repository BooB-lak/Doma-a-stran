(() => {
  const maxClockSkew = 5 * 60 * 1000;

  function publicationDate(value) {
    // Bild uporablja oznaki, ki ju Date.parse v Node in Chromiumu ne pozna.
    const normalized = String(value || "").replace(/\s+(CEST|CET)$/i, (_, zone) =>
      zone.toUpperCase() === "CEST" ? " +0200" : " +0100");
    const timestamp = Date.parse(normalized);
    return Number.isFinite(timestamp) ? timestamp : 0;
  }

  function safeUrl(value, base) {
    if (typeof value !== 'string' || !value.trim()) return null;
    try {
      const url = new URL(value, base);
      return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url : null;
    } catch { return null; }
  }

  function publisherHost(value) {
    return String(value || '').toLowerCase().replace(/^(?:www|m|amp)\./, '');
  }

  function normalizedUrl(value) {
    const url = safeUrl(value);
    if (!url) return '';
    url.protocol = 'https:';
    url.hostname = publisherHost(url.hostname);
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_.+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|cmpid|ocid|campaign|outputType)$/i.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    return url.href;
  }

  function articleId(value) {
    const url = safeUrl(value);
    if (!url) return '';
    const host = publisherHost(url.hostname);
    const path = url.pathname;
    const numeric = host === 'rtvslo.si' ? path.match(/\/(\d{5,})\/?$/)
      : host === 'siol.net' ? path.match(/-(\d{5,})\/?$/)
      : host === 'krone.at' ? path.match(/^\/(\d{5,})\/?$/) : null;
    if (numeric) return host + ':' + numeric[1];
    const bildId=host==='bild.de'?path.match(/[-/]([a-f\d]{24})\/?$/i):null;
    if(bildId)return host+':'+bildId[1].toLowerCase();
    const uuid = path.match(/(?:^|[-/])([a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12})(?:\.html)?\/?$/i);
    if (uuid) return host + ':' + uuid[1].toLowerCase();
    if (host === 'bbc.com' || host === 'bbc.co.uk') {
      const code = path.match(/\/(?:news|sport)\/(?:articles|videos|live)\/([a-z\d]+)\/?$/i) || path.match(/-(\d{6,})\/?$/);
      if (code) return 'bbc:' + code[1].toLowerCase();
    }
    return '';
  }

  function articleKey(item) {
    const link = safeUrl(item?.link);
    if (!link) return '';
    const canonical = safeUrl(item?.canonicalUrl);
    const chosen = canonical && publisherHost(canonical.hostname) === publisherHost(link.hostname) ? canonical.href : link.href;
    const stable = articleId(chosen) || articleId(item?.guid);
    if (stable) return stable;
    const guid = typeof item?.guid === 'string' ? item.guid.trim() : '';
    if (guid && !safeUrl(guid)) return publisherHost(link.hostname) + ':guid:' + guid;
    return normalizedUrl(chosen);
  }

  function titleKey(value) {
    return String(value || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  }

  function storyAliases(item) {
    const link = safeUrl(item?.link);
    if (!link) return [];
    const canonical = safeUrl(item?.canonicalUrl);
    return [...new Set([
      articleKey(item), normalizedUrl(link.href),
      canonical && publisherHost(canonical.hostname) === publisherHost(link.hostname) ? normalizedUrl(canonical.href) : ''
    ].filter(Boolean))];
  }

  function uniqueStories(items) {
    const stories = new Set(), titles = new Set(), result = [];
    for (const item of Array.isArray(items) ? items : []) {
      const aliases = storyAliases(item);
      const title = titleKey(item?.title);
      if (!aliases.length || !title) continue;
      const duplicate = aliases.some(key => stories.has(key)) || titles.has(title);
      aliases.forEach(key => stories.add(key));
      titles.add(title);
      if (duplicate) continue;
      result.push(item);
    }
    return result;
  }

  function orderedItems(items, now = Date.now(), count = 12) {
    return uniqueStories(items).filter(item => !Number.isFinite(item.date) || item.date <= now + maxClockSkew).slice(0, count);
  }

  function newest(items, now = Date.now(), count = 6) {
    return uniqueStories(items).filter(item=>activityDate(item,now)>0).sort((a,b)=>activityDate(b,now)-activityDate(a,now)).slice(0,count);
  }

  function withKnownMetadata(current, previous) {
    const known = new Map();
    for (const item of uniqueStories(previous)) for (const key of storyAliases(item)) if (!known.has(key)) known.set(key, item);
    return uniqueStories(current).map(item => {
      const old = storyAliases(item).map(key => known.get(key)).find(Boolean);
      if (!old) return { ...item };
      return {
        ...item,
        date: ((old.metadataAttemptedAt||0)>(item.metadataAttemptedAt||0)?old.publishedAt:0) || item.publishedAt || old.publishedAt || item.date || old.date || 0,
        publishedAt: ((old.metadataAttemptedAt||0)>(item.metadataAttemptedAt||0)?old.publishedAt:0) || item.publishedAt || old.publishedAt || 0,
        updatedAt: Math.max(item.updatedAt || 0, old.updatedAt || 0),
        timelineAt: Math.max(item.timelineAt || 0, old.timelineAt || 0),
        metadataAttemptedAt: Math.max(item.metadataAttemptedAt || 0,old.metadataAttemptedAt || 0),
        sourceDate: item.sourceDate || old.sourceDate || 0,
        image: item.image || old.image || '',
        ...(item.title === old.title && !item.titleSl && old.titleSl ? { titleSl: old.titleSl } : {})
      };
    });
  }

  function isArticleUrl(value, source) {
    const url = safeUrl(value, source.homepage);
    const home = safeUrl(source.homepage);
    if (!url || !home || publisherHost(url.hostname) !== publisherHost(home.hostname)) return false;
    const path = url.pathname;
    if (/\/(?:tag|tags|avtor|avtorji|author|authors|iskanje|search|live-cams)\//i.test(path)) return false;
    if (/^\/(?:services?|datenschutz|impressum|privacy|terms|kontakt|contact|abo|abonnement|subscribe|account|login|newsletter|rss)(?:\/|[-.])/i.test(path)) return false;
    if (['rtvslo', 'siol', 'krone', 'spiegel'].includes(source.id)) return !!articleId(url.href);
    if (source.id === 'bbc') return !!articleId(url.href);
    if (source.id === '24ur') return /\/(?:novice|sport|popin|ekskluziv|znanost-in-tehnologija|zanimivosti)\/.+\.html$/i.test(path);
    if (source.id === 'zurnal') return /-\d{5,}\/?$/.test(path);
    if (source.id === 'reuters') return !!reutersArticleUrl(url.href);
    if (source.id === 'nyt') return /\/\d{4}\/\d{2}\/\d{2}\/.+\.html$/.test(path) || /^\/live\/\d{4}\/\d{2}\/\d{2}\/.+/.test(path);
    if (source.id === 'guardian') return /\/\d{4}\/[a-z]{3}\/\d{1,2}\/.+/i.test(path);
    if (source.id === 'aljazeera') return /\/(?:news|features|economy|sports|opinions)\/(?:liveblog\/)?\d{4}\/\d{1,2}\/\d{1,2}\/.+/i.test(path);
    if (source.id === 'hop') return /\/\d{4}\/\d{2}\/\d{2}\/.+/.test(path);
    if (source.id === 'bild') return !!articleId(url.href) || /\/.+\.html$/.test(path) && !/\/(?:themen|regional|sport)\/index\.html$/.test(path);
    if (source.id === 'rainews' || source.id === 'lemonde') return /\/.+\.html$/.test(path) && /\/\d{4}\//.test(path);
    if (source.id === 'elpais') return /\/\d{4}-\d{2}-\d{2}\/.+\.html$/.test(path);
    return false;
  }

  function htmlAttributes(tag, decodeText) {
    const attrs = {};
    for (const [, name, quoted, single, bare] of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) attrs[name.toLowerCase()] = decodeText(quoted ?? single ?? bare ?? '');
    return attrs;
  }

  function parseHomepage(html, source, decodeText, support = [], count = 12) {
    let body = String(html || '').replace(/<!--[^]*?-->/g, '').replace(/<(script|style|nav|footer)\b[^>]*>[^]*?<\/\1\s*>/gi, '');
    body = body.match(/<main\b[^>]*>([^]*?)<\/main\s*>/i)?.[1] || body;
    const text = value => decodeText(String(value || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    const candidates = new Map();
    for (const [, rawAttrs, inner] of body.matchAll(/<a\b([^>]*?)>([^]*?)<\/a\s*>/gi)) {
      const attrs = htmlAttributes(rawAttrs, decodeText);
      const url = safeUrl(attrs.href, source.homepage);
      if (!url || !isArticleUrl(url.href, source)) continue;
      const clean = inner.replace(/<span\b[^>]*class=["'][^"']*\b(?:kicker|category|rubric|label)\b[^"']*["'][^>]*>[^]*?<\/span>/gi, '');
      const heading = clean.match(/<h[1-6]\b[^>]*>([^]*?)<\/h[1-6]\s*>/i)?.[1];
      const titleText = text(heading || clean);
      const imageTag = inner.match(/<img\b[^>]*>/i)?.[0];
      const imageAttrs = imageTag ? htmlAttributes(imageTag, decodeText) : {};
      const title = titleText.length >= 12 ? titleText : text(attrs.title || imageAttrs.alt);
      const rank = heading ? 3 : titleText.length >= 12 ? 2 : 1;
      const rawImage = imageAttrs['data-src'] || imageAttrs['data-original'] || imageAttrs.src || (imageAttrs['data-srcset'] || imageAttrs.srcset || '').split(',').at(-1)?.trim().split(/\s+/)[0];
      const image = safeUrl(rawImage, source.homepage)?.href || '';
      const key = articleKey({ link: url.href });
      const existing = candidates.get(key);
      if (existing) {
        if (!existing.image && image) existing.image = image;
        if (title.length >= 12 && rank > existing._rank) { existing.title = title; existing.link = url.href; existing._rank = rank; }
      } else candidates.set(key, { title, link: url.href, image, date: 0, _rank: rank });
    }
    return orderedItems(withKnownMetadata([...candidates.values()].filter(item => item.title.length >= 12).map(({ _rank, ...item }) => item), support), Date.now(), count);
  }

  function articleMetadata(html, link, decodeText) {
    const data = { canonicalUrl: '', date: 0, updatedAt: 0 };
    for (const tag of String(html).match(/<(?:meta|link)\b[^>]*>/gi) || []) {
      const attrs = htmlAttributes(tag, decodeText);
      const name = String(attrs.property || attrs.name || '').toLowerCase();
      if (String(attrs.rel).toLowerCase() === 'canonical' || name === 'og:url') {
        const url = safeUrl(attrs.href || attrs.content, link);
        if (url && publisherHost(url.hostname) === publisherHost(safeUrl(link)?.hostname)) data.canonicalUrl = url.href;
      }
      if (['article:published_time', 'date', 'datepublished', 'pubdate'].includes(name)) data.date = publisherDate(attrs.content,link) || data.date;
      if (['article:modified_time', 'datemodified', 'last-modified'].includes(name)) data.updatedAt = publisherDate(attrs.content,link) || data.updatedAt;
    }
    for (const [, json] of String(html).matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([^]*?)<\/script>/gi)) {
      try {
        const walk = node => {
          if (Array.isArray(node)) return node.forEach(walk);
          if (!node || typeof node !== 'object') return;
          const raw=node.url||node.mainEntityOfPage?.['@id']||node['@id'];
          const candidate=typeof raw==='string'?safeUrl(raw,link):null;
          if (/Article|NewsArticle|ReportageNewsArticle|BlogPosting/.test(String(node['@type'])) && (!candidate||articleKey({link:candidate.href})===articleKey({link}))) {
            data.date = data.date || publisherDate(node.datePublished,link);
            data.updatedAt = data.updatedAt || publisherDate(node.dateModified,link);
          }
          if (node['@graph']) walk(node['@graph']);
        };
        walk(JSON.parse(json));
      } catch {}
    }
    return data;
  }


  const hopPostsUrl = "https://hop.si/wp-json/wp/v2/posts?per_page=12&orderby=date&order=desc&_embed=wp%3Afeaturedmedia&_fields=title,link,date_gmt,modified_gmt,_links,_embedded";

  function parseHopPosts(posts, decodeTitle) {
    if (!Array.isArray(posts)) return [];
    return posts.map(post => {
      const media = post?._embedded?.["wp:featuredmedia"]?.[0];
      const sizes = media?.media_details?.sizes;
      return {
        title: decodeTitle(post?.title?.rendered || "").trim(),
        link: post?.link || "",
        image: sizes?.medium_large?.source_url || sizes?.large?.source_url || media?.source_url || "",
        date: publicationDate(post?.date_gmt ? post.date_gmt + "Z" : ""),
        publishedAt: publicationDate(post?.date_gmt ? post.date_gmt + "Z" : ""),
        updatedAt: publicationDate(post?.modified_gmt ? post.modified_gmt + "Z" : "")
      };
    });
  }

  const reutersSitemapUrl = 'https://www.reuters.com/arc/outboundfeeds/news-sitemap/?outputType=xml';
  const reutersFeedUrls = [
    'https://feed.quanwenrss.com/feed/reuters-latest.xml',
    'https://feed.quanwenrss.com/feed/reuters-world.xml',
    'https://feed.quanwenrss.com/feed/reuters-business.xml',
    'https://feed.quanwenrss.com/feed/reuters-technology.xml',
    'https://feed.quanwenrss.com/feed/reuters-markets.xml'
  ];

  function reutersArticleUrl(value) {
    try {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol) || !['www.reuters.com', 'reuters.com'].includes(url.hostname)) return '';
      if (!/-\d{4}-\d{2}-\d{2}\/?$/.test(url.pathname)) return '';
      url.protocol = 'https:';
      url.hostname = 'www.reuters.com';
      url.search = '';
      url.hash = '';
      url.pathname = url.pathname.replace(/\/?$/, '/');
      return url.href;
    } catch {
      return '';
    }
  }

  function reutersImageUrl(value) {
    if (!value) return '';
    try {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol)) return '';
      const path = url.pathname.toLowerCase();
      if (/466bjjq7pvgy5o53nz3kl65mhm/.test(path)) return '';
      if (/(?:^|\/)(?:reuters[-_])?(?:logo|favicon|default|placeholder)[-_.\/]/.test(path)) return '';
      if (/(?:^|\/)reuters[-_]logo(?:[-_.\/]|$)/.test(path)) return '';
      if (url.hostname === 'news.google.com' || url.hostname.endsWith('.gstatic.com')) return '';
      return url.href;
    } catch {
      return '';
    }
  }

  function reutersItems(items) {
    const articles = items.flatMap(item => {
      const link = reutersArticleUrl(item?.link);
      return link ? [{ ...item, link, image: reutersImageUrl(item.image) }] : [];
    });
    const images = new Map();
    for (const item of articles) {
      if (item.image && !images.has(item.link)) images.set(item.link, item.image);
    }
    return articles.map(item => item.image ? item : { ...item, image: images.get(item.link) || '' });
  }

  function parseReutersSitemap(xml, decodeText) {
    const text = (block, name) => {
      const match = block.match(new RegExp('<' + name + '\\b[^>]*>([\\s\\S]*?)</' + name + '\\s*>', 'i'));
      return match ? decodeText(match[1].replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, '')).trim() : '';
    };
    const items = [];
    for (const [, block] of xml.matchAll(/<url\b[^>]*>([\s\S]*?)<\/url\s*>/gi)) {
      const link = reutersArticleUrl(text(block, 'loc'));
      const title = text(block, 'news:title');
      const date = publicationDate(text(block, 'news:publication_date'));
      const image = reutersImageUrl(text(block, 'image:loc') || text(block, 'video:thumbnail_loc'));
      if (link && title && date) items.push({ title, link, image, date });
    }
    return items;
  }

  function translationText(original, translated) {
    if (typeof translated !== 'string') return '';
    const text = translated.replace(/\s+/g, ' ').trim();
    const comparable = value => String(value).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    if (!text || comparable(text) === comparable(original)) return '';
    if (/MYMEMORY WARNING|QUERY LENGTH LIMIT|INVALID LANGUAGE|TOO MANY REQUESTS|QUOTA EXCEEDED|PLEASE SELECT TWO DISTINCT LANGUAGES|DAILY LIMIT|INVALID API KEY/i.test(text)) return '';
    return text;
  }

  function structuredNewsObjects(html) {
    const objects = [];
    for (const [, attributes, body] of String(html || '').matchAll(/<script\b([^>]*)>([^]*?)<\/script\s*>/gi)) {
      if (/\btype\s*=\s*["']application\/(?:ld\+)?json["']/i.test(attributes)) {
        try { objects.push(JSON.parse(body)); } catch {}
      }
      for (const marker of ['Fusion.globalContent=', 'Fusion.globalContent =']) {
        const start = body.indexOf(marker);
        if (start < 0) continue;
        const offset = body.indexOf('{', start + marker.length);
        if (offset < 0) continue;
        let depth = 0, quoted = false, escaped = false;
        for (let i = offset; i < body.length; i++) {
          const ch = body[i];
          if (quoted) { if (escaped) escaped = false; else if (ch === '\\') escaped = true; else if (ch === '"') quoted = false; }
          else if (ch === '"') quoted = true;
          else if (ch === '{') depth++;
          else if (ch === '}' && --depth === 0) {
            try { objects.push(JSON.parse(body.slice(offset, i + 1))); } catch {}
            break;
          }
        }
      }
    }
    return objects;
  }

  function structuredStoryImages(html, base) {
    const found = new Map();
    let visited = 0;
    const imageUrl = value => {
      if (Array.isArray(value)) return value.map(imageUrl).find(Boolean) || '';
      const raw = typeof value === 'string' ? value : value?.url || value?.contentUrl || value?.src;
      const url = safeUrl(raw, base);
      return url ? reutersImageUrl(url.href) : '';
    };
    const visit = (value, depth = 0) => {
      if (!value || typeof value !== 'object' || depth > 35 || ++visited > 40000) return;
      if (Array.isArray(value)) { value.forEach(item => visit(item, depth + 1)); return; }
      const rawLink = value.canonical_url || value.website_url || value.url || value.mainEntityOfPage?.['@id'] || value.mainEntityOfPage || value['@id'];
      let link = safeUrl(typeof rawLink === 'string' ? rawLink : '', base)?.href;
      const isArticle = /Article|BlogPosting/.test(String(value['@type'] || '')) || value.type === 'story';
      if (!link && isArticle) link = base;
      const image = imageUrl(value.promo_items?.basic || value.image || value.thumbnailUrl || value.thumbnail);
      if (link && image && (isArticle || reutersArticleUrl(link))) found.set(articleKey({ link }), image);
      Object.values(value).forEach(child => visit(child, depth + 1));
    };
    structuredNewsObjects(html).forEach(value => visit(value));
    return found;
  }

  function articleImageFromHtml(html, link, decodeText = value => value) {
    const images = structuredStoryImages(html, link);
    const structured = images.get(articleKey({ link }));
    if (structured) return structured;
    for (const tag of String(html || '').match(/<(?:meta|link)\b[^>]*>/gi) || []) {
      const attrs = htmlAttributes(tag, decodeText);
      const name = String(attrs.property || attrs.name || '').toLowerCase();
      if (!['og:image', 'og:image:secure_url', 'twitter:image', 'twitter:image:src'].includes(name) && attrs.rel !== 'image_src') continue;
      const url = safeUrl(attrs.content || attrs.href, link);
      const image = url && reutersImageUrl(url.href);
      if (image) return image;
    }
    return '';
  }

  function reutersSectionUrls(items) {
    const urls = new Set();
    for (const item of items) {
      const link = reutersArticleUrl(item?.link);
      if (!link || item.image) continue;
      const parts = new URL(link).pathname.split('/').filter(Boolean);
      if (parts.length > 2) urls.add('https://www.reuters.com/' + parts.slice(0, 2).join('/') + '/');
      else if (parts.length > 1) urls.add('https://www.reuters.com/' + parts[0] + '/');
    }
    return [...urls].slice(0, 4);
  }

  function reutersImagesFromIndex(html, source, decodeText) {
    const images = structuredStoryImages(html, source.homepage);
    for (const item of parseHomepage(html, source, decodeText)) if (item.image) images.set(articleKey(item), item.image);
    return images;
  }


  function newsState(items, now = Date.now()) {
    const dates = (Array.isArray(items) ? items : []).map(item => activityDate(item,now)).filter(date => Number.isFinite(date) && date > 0 && date <= now + maxClockSkew);
    const latestDate = dates.length ? Math.max(...dates) : 0;
    return { latestDate, stale: latestDate > 0 && now - latestDate > 24 * 60 * 60 * 1000 };
  }

  function selectFeedItems(groups, now = Date.now(), count = 12) {
    const available = groups.filter(Array.isArray).map(items => newest(items, now, count)).filter(items => items.length);
    const recent = available.filter(items => !newsState(items, now).stale);
    return newest((recent.length ? recent : available).flat(), now, count);
  }

  function chooseNewsSnapshot(incoming, saved, now = Date.now()) {
    if (!incoming?.items?.length) return saved?.items?.length ? saved : incoming;
    if (!saved?.items?.length) return incoming;
    const oldTime = Number(saved.checkedAt) || 0;
    const newTime = Number(incoming.checkedAt) || 0;
    if (newTime > now + maxClockSkew) return saved;
    if (incoming.success === false && saved.success !== false) return saved;
    const newHealth = newsState(incoming.items, now), oldHealth = newsState(saved.items, now);
    if (newHealth.stale && !oldHealth.stale && oldHealth.latestDate && oldTime > now - 24 * 60 * 60 * 1000) return saved;
    if (oldTime > newTime) return saved;
    return incoming;
  }

  const publisherZones = {'siol.net':'Europe/Ljubljana','24ur.com':'Europe/Ljubljana','rtvslo.si':'Europe/Ljubljana','zurnal24.si':'Europe/Ljubljana','hop.si':'Europe/Ljubljana','reuters.com':'UTC','nytimes.com':'America/New_York','bbc.com':'Europe/London','bbc.co.uk':'Europe/London','theguardian.com':'Europe/London','aljazeera.com':'Asia/Qatar','spiegel.de':'Europe/Berlin','bild.de':'Europe/Berlin','krone.at':'Europe/Vienna','rainews.it':'Europe/Rome','lemonde.fr':'Europe/Paris','elpais.com':'Europe/Madrid'};

  function publisherDate(value, link) {
    const text = String(value || '').trim();
    const match = text.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/);
    if (!match) return publicationDate(text);
    const zone = publisherZones[publisherHost(safeUrl(link)?.hostname)] || 'UTC';
    const desired = Date.UTC(...match.slice(1).map((part, i) => i === 1 ? Number(part) - 1 : Number(part || 0)));
    const format = new Intl.DateTimeFormat('en-GB', {timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
    let estimate = desired;
    for (let i = 0; i < 2; i++) {
      const parts = Object.fromEntries(format.formatToParts(estimate).filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]));
      const local = Date.UTC(parts.year,parts.month-1,parts.day,parts.hour,parts.minute,parts.second);
      estimate += desired - local;
    }
    return estimate;
  }

  function activityDate(item, now = Date.now()) {
    const valid = [item?.publishedAt, item?.date, item?.updatedAt, item?.timelineAt].filter(date => Number.isFinite(date) && date > 0 && date <= now + maxClockSkew);
    return valid.length ? Math.max(...valid) : 0;
  }

  function officialLatestPage(source, now = Date.now()) {
    if(source.id==='reuters'){
      const date=new Date(now);
      return 'https://www.reuters.com/sitemap/'+date.getUTCFullYear()+'-'+String(date.getUTCMonth()+1).padStart(2,'0')+'/'+String(date.getUTCDate()).padStart(2,'0')+'/1/';
    }
    const routes = {siol:'https://siol.net/pregled-dneva','24ur':'https://www.24ur.com/sveze',guardian:'https://www.theguardian.com/tone/news',bild:'https://www.bild.de/home/newsticker/news/alle-news-54190636.bild.html',lemonde:'https://www.lemonde.fr/actualite-en-continu/',elpais:'https://elpais.com/ultimas-noticias/'};
    return routes[source.id] || source.homepage;
  }

  function parseTimeline(html, source, decodeText, support = [], count = 24) {
    const candidates = parseHomepage(html,source,decodeText,support,count);
    const records = new Map();
    const put = item => {
      const key = articleKey(item);
      if (!key) return;
      const old = records.get(key);
      records.set(key,old ? {...old,...item,image:item.image||old.image,date:item.date||old.date,publishedAt:item.publishedAt||old.publishedAt,updatedAt:Math.max(item.updatedAt||0,old.updatedAt||0),timelineAt:Math.max(item.timelineAt||0,old.timelineAt||0)} : item);
    };
    for (const [, block] of String(html).matchAll(/<article\b[^>]*>([^]*?)<\/article\s*>/gi)) {
      const times = [...block.matchAll(/<time\b[^>]*>/gi)].map(([tag]) => htmlAttributes(tag,decodeText));
      const published = times.find(attrs => /datepublished/i.test(attrs.itemprop||''));
      const modified = times.find(attrs => /datemodified/i.test(attrs.itemprop||''));
      for (const item of parseHomepage(block,source,decodeText,[],4)) {
        const timelineAt = Math.max(0,...times.map(attrs => publisherDate(attrs.datetime,item.link)));
        const publishedAt = published ? publisherDate(published.datetime,item.link) : 0;
        put({...item,date:publishedAt||timelineAt,publishedAt,updatedAt:modified?publisherDate(modified.datetime,item.link):0,timelineAt});
      }
    }
    let visited = 0;
    const visit = (value, depth = 0) => {
      if (!value || typeof value !== 'object' || depth > 35 || ++visited > 40000) return;
      if (Array.isArray(value)) {value.forEach(item=>visit(item,depth+1));return;}
      const raw = value.canonical_url||value.website_url||value.url||value.mainEntityOfPage?.['@id']||value['@id'];
      const link = safeUrl(typeof raw==='string'?raw:'',source.homepage)?.href;
      const headline = value.headline||value.headlines?.basic||value.title;
      if (link&&isArticleUrl(link,source)&&typeof headline==='string'&&headline.length>=12) {
        const publishedAt=publisherDate(value.datePublished||value.first_publish_date||value.publication_date,link);
        const updatedAt=publisherDate(value.dateModified||value.last_updated_date,link);
        const imageValue=value.promo_items?.basic||value.image;
        const image=safeUrl(typeof imageValue==='string'?imageValue:imageValue?.url,link)?.href||'';
        put({title:decodeText(headline).replace(/<[^>]+>/g,' ').trim(),link,image,date:publishedAt,publishedAt,updatedAt});
      }
      Object.values(value).forEach(child=>visit(child,depth+1));
    };
    structuredNewsObjects(html).forEach(value=>visit(value));
    const combined=withKnownMetadata(candidates,[...records.values(),...support]);
    return uniqueStories([...combined,...newest([...records.values()],Date.now(),count)]).slice(0,count);
  }

  function metadataDue(item, now = Date.now()) {
    const checked=Number(item?.metadataAttemptedAt)||0;
    if(item?.sourceDate>checked&&checked>0)return true;
    if (now-checked<5*60*1000) return false;
    if (!item?.image||!item?.publishedAt) return true;
    return /\/(?:live|liveblog)\/|\blive\b|en direct/i.test(item.link+' '+item.title) && now-checked>5*60*1000;
  }

  const news = { activityDate, publisherDate, officialLatestPage, parseTimeline, metadataDue, newsState, selectFeedItems, chooseNewsSnapshot, translationText, articleImageFromHtml, reutersSectionUrls, reutersImagesFromIndex, isArticleUrl, articleKey, articleId, normalizedUrl, uniqueStories, orderedItems, withKnownMetadata, parseHomepage, articleMetadata, publicationDate, newest, hopPostsUrl, parseHopPosts, reutersSitemapUrl, reutersFeedUrls, reutersItems, reutersArticleUrl, reutersImageUrl, parseReutersSitemap };
  if (typeof module === "object" && module.exports) module.exports = news;
  else globalThis.newsFreshness = news;
})();

