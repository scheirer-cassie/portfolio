import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { HtmlBasePlugin } from "@11ty/eleventy";
import pluginRss from "@11ty/eleventy-plugin-rss";
import { eleventyImageTransformPlugin } from "@11ty/eleventy-img";

const site = JSON.parse(fs.readFileSync("./_data/site.json", "utf8"));

// ---- helpers -------------------------------------------------------------
// theme slugs: lowercase, spaces → -
const slugify = (s) => String(s ?? "").toLowerCase().trim().replace(/\s+/g, "_");
const kwSlug = (s) => String(s ?? "").toLowerCase().trim().replace(/\s+/g, "-");
const mediaSlug = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const asList = (v) => (v == null || v === "" ? [] : Array.isArray(v) ? v : [v]);

const catIndex = (item) => {
  const i = site.categories.indexOf((item.data.categories || [])[0]);
  return i === -1 ? site.categories.length : i;
};
// ongoing = end "present", or a years label like "ongoing" / "in progress"
const isOngoing = (data) =>
  String(data.end || "").toLowerCase() === "present" ||
  /\b(ongoing|in progress|present|now)\b/i.test(String(data.years || ""));
// default sort: ongoing first, then newest start year, then title
const byNewest = (a, b) =>
  Number(isOngoing(b.data)) - Number(isOngoing(a.data)) ||
  (Number(b.data.start) || 0) - (Number(a.data.start) || 0) ||
  String(a.data.title).localeCompare(String(b.data.title));
const byDateDesc = (a, b) => b.date - a.date || b.inputPath.localeCompare(a.inputPath);

// Collections of objects (content/collections/<folder>/). Their fields are read from the forms
// in .pages.yml, so adding a field or a whole new collection there is all the site needs.
const flatten = (entries) => (entries || []).flatMap((e) => (e.type === "group" ? flatten(e.items) : [e]));
const itemFields = {};
const bodyLabels = {}; // what each form calls its main text, e.g. "Fun facts"
for (const e of flatten(yaml.load(fs.readFileSync("./.pages.yml", "utf8")).content)) {
  const m = String(e.path || "").match(/^content\/collections\/([^/]+)\/?$/);
  if (!m) continue;
  bodyLabels[m[1]] = (e.fields || []).find((f) => f.name === "body")?.label;
  itemFields[m[1]] = (e.fields || []).filter(
    (f) => f.name !== "title" && f.name !== "body" && !f.hidden && !["image", "object", "rich-text"].includes(f.type)
  );
}
// "1965", 1965 and "c. 1965" all sort as 1965
const yearOf = (v) => Number((String(v ?? "").match(/\d{4}/) || [0])[0]);

export default function (eleventyConfig) {
  // ---- plugins -----------------------------------------------------------
  eleventyConfig.addPlugin(HtmlBasePlugin); // honours pathPrefix for <username>.github.io/<repo>
  eleventyConfig.addPlugin(pluginRss);
  // Any <img src="/content/..."> in the output is resized and converted to WebP + JPEG.
  eleventyConfig.addPlugin(eleventyImageTransformPlugin, {
    formats: ["webp", "jpeg"],
    widths: [480, 960, 1600],
    failOnError: false,
    sharpOptions: { animated: true }, // animated GIFs stay animated (as WebP); the JPEG fallback is the first frame
    htmlOptions: {
      imgAttributes: { loading: "lazy", decoding: "async" },
    },
  });

  // ---- files -------------------------------------------------------------
  // "Site is live" switch (site.json "live", in Pages CMS → Site settings).
  // Off: the published site is only a coming-soon page. `npm start` always shows everything.
  const live = site.live !== false || process.env.ELEVENTY_RUN_MODE === "serve";
  eleventyConfig.addGlobalData("live", live);
  eleventyConfig.addPassthroughCopy({ "src/static": "/" }); // CNAME (keeps cassmakes.com), cv.pdf
  if (live) {
    eleventyConfig.addPassthroughCopy({ "src/assets": "assets" });
    eleventyConfig.addPassthroughCopy("src/images"); // uploads from Pages CMS, kept at /src/images/… so social previews can link them
    eleventyConfig.ignores.add("src/coming-soon/**");
  } else {
    for (const g of ["content/**", "src/pages/**"]) eleventyConfig.ignores.add(g);
  }
  eleventyConfig.addWatchTarget("src/assets/");
  eleventyConfig.ignores.add("README.md");
  eleventyConfig.ignores.add("PLAN.md");

  // "draft: true" (the "Draft" switch on updates in Pages CMS) keeps a page off the published
  // site completely: no page, no lists, no feed. `npm start` still shows drafts.
  eleventyConfig.addPreprocessor("drafts", "md", (data) => {
    if (data.draft === true && process.env.ELEVENTY_RUN_MODE !== "serve") return false;
  });

  // ---- collections (all generated from frontmatter) ----------------------
  // "listed: false" (the "Show in project lists" switch in Pages CMS) keeps a project
  // out of every list and the nav; its own page is still built and reachable by link.
  const projects = (api) =>
    api.getFilteredByGlob("content/projects/**/*.md") // any folder depth; folders are just for tidying
      .filter((p) => p.data.listed !== false);
  eleventyConfig.addCollection("projects", (api) => projects(api).sort(byNewest));
  // every project page, listed or not (for @file-name links in text lists)
  eleventyConfig.addCollection("allProjects", (api) => api.getFilteredByGlob("content/projects/**/*.md"));
  // nav order: grouped by first category (in site.json order), newest first inside each
  eleventyConfig.addCollection("projectsNav", (api) =>
    projects(api).sort((a, b) => catIndex(a) - catIndex(b) || byNewest(a, b))
  );
  eleventyConfig.addCollection("updates", (api) =>
    api.getFilteredByGlob("content/updates/*.md").sort(byDateDesc)
  );
  eleventyConfig.addCollection("themes", (api) => {
    const seen = new Map();
    for (const p of projects(api)) {
      for (const k of asList(p.data.themes)) seen.set(mediaSlug(k), k);
    }
    const order = site.themes || [];
    const rank = (n) => { const i = order.indexOf(n); return i === -1 ? order.length : i; };
    return [...seen.entries()]
      .map(([slug, name]) => ({ slug, name }))
      .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  });
  // medium tags in use, in the order the CMS dropdown lists them
  eleventyConfig.addCollection("media", (api) => {
    const order = (site.media || []);
    const used = new Map();
    for (const p of projects(api)) for (const m of asList(p.data.medium)) used.set(mediaSlug(m), m);
    const rank = (n) => { const i = order.indexOf(n); return i === -1 ? order.length : i; };
    return [...used.entries()].map(([slug, name]) => ({ slug, name }))
      .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
  });
  // things inside collections (one camera, …), newest first like everything else
  eleventyConfig.addCollection("items", (api) =>
    api.getFilteredByGlob("content/collections/*/*.md").sort(
      (a, b) => yearOf(b.data.year) - yearOf(a.data.year) || String(a.data.title).localeCompare(String(b.data.title))
    )
  );
  eleventyConfig.addCollection("about", (api) => api.getFilteredByGlob("content/about.md"));

  // ---- filters -----------------------------------------------------------
  eleventyConfig.addFilter("slug", slugify);
  eleventyConfig.addFilter("kwslug", kwSlug);
  eleventyConfig.addFilter("mediaslug", mediaSlug);
  eleventyConfig.addFilter("aslist", asList);
  eleventyConfig.addFilter("isoDate", (d) => new Date(d).toISOString().slice(0, 10));

  eleventyConfig.addFilter("years", (data) => {
    if (data.years) return data.years;
    const { start, end } = data;
    if (!end) return String(start); // empty end = a one-year piece
    if (end === "present") return `${start}–now`;
    return String(end) === String(start) ? String(start) : `${start}–${end}`;
  });

  eleventyConfig.addFilter("inFolder", (items, folder) =>
    (items || []).filter((i) => i.data.inCollection === folder)
  );
  const show = (v) => (v === true ? "yes" : v === false ? "no" : asList(v).join(", "));
  // label/value rows for an item page: the form's fields, then the free-form "details" list
  eleventyConfig.addFilter("itemRows", function (folder) {
    const data = this.ctx;
    return [
      ...(itemFields[folder] || []).map((f) => ({ label: f.label || f.name, value: show(data[f.name]) })),
      ...asList(data.details).map((d) => ({ label: d.label, value: show(d.value) })),
    ].filter((r) => r.label && r.value !== "");
  });
  // years and prices sort as numbers ("c. 1955" → 1955, "$1,582" → 1582); anything else as text
  const sortKey = (f, text) => {
    if (f.name === "year") return yearOf(text) || "";
    const money = text.match(/^[$€£]\s*([\d,]+(?:\.\d+)?)/);
    return money ? Number(money[1].replace(/,/g, "")) : "";
  };
  // table view of a collection: one column per form field that at least one item fills in
  eleventyConfig.addFilter("itemTable", (items, folder) => {
    const fields = (itemFields[folder] || []).filter((f) => items.some((i) => show(i.data[f.name]) !== ""));
    const brandShown = fields.some((f) => f.name === "brand");
    return {
      columns: fields.map((f) => f.label || f.name),
      photos: items.some((i) => asList(i.data.images).length),
      text: items.some((i) => String(i.content || "").trim()),
      rows: items.map((i) => {
        const { title, brand } = i.data;
        const lead = String(brand ?? "").trim() + " ";
        // the brand has its own column, so leave it off the name here
        const name = brandShown && lead !== " " && title.startsWith(lead) ? title.slice(lead.length) : title;
        return { item: i, name, cells: fields.map((f) => ({ text: show(i.data[f.name]), key: sortKey(f, show(i.data[f.name])) })) };
      }),
    };
  });
  // "items per row" from the CMS: a whole number from 1 to 6, or nothing
  eleventyConfig.addFilter("perRow", (v) => {
    const n = Math.round(Number(v));
    return n >= 1 ? Math.min(n, 6) : "";
  });
  eleventyConfig.addFilter("bodyLabel", (folder) => bodyLabels[folder] || "notes");
  eleventyConfig.addFilter("lines", (text) =>
    String(text ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  );
  // "-- crossed out --" → <s>crossed out</s>; everything else is escaped as plain text
  const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const struck = (t) => esc(t).replace(/--\s*(.+?)\s*--/g, "<s>$1</s>");
  // a text list split at lines starting with "#": [{ heading, entries }]; headings don't count as entries
  eleventyConfig.addFilter("listGroups", function (lines, projects) {
    const groups = [{ heading: "", entries: [] }];
    for (let l of lines) {
      if (l.startsWith("#")) groups.push({ heading: l.replace(/^#+\s*/, ""), entries: [] });
      else {
        // "@file-name" anywhere in the line links the entry to that project (the tag itself isn't shown)
        let url = "";
        l = l.replace(/(^|\s)@([\w\/-]+)/, (_, sp, ref) => {
          const slug = ref.split("/").filter(Boolean).pop();
          const p = (projects || []).find((x) => x.data.slug === slug);
          if (p) url = p.url;
          else console.warn(`[text list] no project called "${slug}" (from @${ref} in ${this.page?.inputPath})`);
          return sp;
        }).replace(/\s{2,}/g, " ").trim();
        // "-- Old name (Julie) 💯 --" means the same as "-- Old name -- (Julie) 💯": the source isn't crossed out
        l = l.replace(/--\s*(.*\S)\s*(\([^()]+\))\s*(\p{Extended_Pictographic}*)\s*--\s*$/u, "-- $1 -- $2 $3").trim();
        // "Top rack (Phoebe) 💯" → name "Top rack 💯", source "Phoebe": a closing (…) is where it came from
        const m = l.match(/^(.*\S)\s*\(([^()]+)\)\s*(\p{Extended_Pictographic}*)\s*$/u);
        const e = m ? { name: m[1] + (m[3] ? " " + m[3] : ""), source: m[2] } : { name: l };
        const name = struck(e.name);
        groups.at(-1).entries.push({ name: url ? `<a href="${url}">${name}</a>` : name, source: e.source && struck(e.source) });
      }
    }
    return groups.filter((g) => g.heading || g.entries.length);
  });
  eleventyConfig.addFilter("listCount", (lines) => lines.filter((l) => !l.startsWith("#")).length);

  eleventyConfig.addFilter("isOngoing", (data) => isOngoing(data || {}));

  eleventyConfig.addFilter("inCategory", (items, cat) =>
    (items || []).filter((p) => asList(p.data.categories).includes(cat))
  );

  eleventyConfig.addFilter("neighbours", (items, url) => {
    const i = items.findIndex((p) => p.url === url);
    if (i === -1 || items.length < 2) return null;
    return {
      prev: items[(i - 1 + items.length) % items.length],
      next: items[(i + 1) % items.length],
    };
  });

  eleventyConfig.addFilter("indexOfUrl", (items, url) => (items || []).findIndex((p) => p.url === url));

  eleventyConfig.addFilter("projectBySlug", (items, slug) =>
    (items || []).find((p) => p.data.slug === slug)
  );

  eleventyConfig.addFilter("relatedUpdates", (updates, slug) =>
    (updates || []).filter((u) => asList(u.data.project).includes(slug))
  );

  // "~/projects/research/" → [{label:"~/",href:"/"}, {label:"projects/",href:"/projects/"}, {label:"research/"}]
  eleventyConfig.addFilter("crumbs", (str) => {
    const rest = String(str).replace(/^~\//, "");
    const parts = rest.split("/").filter(Boolean);
    const out = [{ label: "~/", href: "/" }];
    parts.forEach((part, i) => {
      const isFile = i === parts.length - 1 && !rest.endsWith("/");
      out.push({
        label: isFile ? part : part + "/",
        href: "/" + parts.slice(0, i + 1).join("/") + "/",
      });
    });
    delete out[out.length - 1].href; // current location isn't a link
    return out;
  });

  // Returns a site-root path for an image next to a content file, or null if it doesn't exist yet
  // (templates then draw a grey placeholder instead).
  eleventyConfig.addFilter("imgSrc", (file, inputPath) => {
    if (!file) return null;
    const src = typeof file === "object" ? file.src : file;
    if (!src) return null;
    if (/^https?:/.test(src)) return src;
    // "/src/images/x.jpg" (Pages CMS uploads) is from the project root; anything else is next to the content file
    const full = src.startsWith("/") ? path.join(".", src) : path.join(path.dirname(inputPath), src);
    if (!fs.existsSync(full)) return null;
    return "/" + path.relative(".", full).split(path.sep).join("/");
  });
  // flip book: the "Photo details" entry for one photo (matched by file name), as
  // [[label, [{ text, url }, …]], …] with blanks left out. "series" holds project file names,
  // shown as links to those projects; a name with no matching project is shown as plain text.
  // "camera" links to its page in the cameras collection when its name (or file name) is there.
  eleventyConfig.addFilter("photoInfo", (file, details, projects, items) => {
    const name = (f) => path.basename(String((f && typeof f === "object" ? f.src : f) || ""));
    const d = asList(details).find((x) => x && x.photo && name(x.photo) === name(file)) || {};
    const text = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? "").trim());
    const series = asList(d.series).map(text).filter(Boolean).map((s) => {
      const slug = s.replace(/^@/, "").replace(/\.md$/, "");
      const p = (projects || []).find((x) => x.data.slug === slug);
      return p ? { text: p.data.title, url: p.url } : { text: s };
    });
    const plain = (v) => (text(v) ? [{ text: text(v) }] : []);
    // "Canon EOS R5", "EOS R5", "canon-eos-r5" and "canon eos r5" are all the same camera
    const key = (v) => text(v).toLowerCase().replace(/\.md$/, "").replace(/[^\p{L}\p{N}]+/gu, "");
    const cams = (items || []).filter((i) => i.data.inCollection === "cameras");
    const words = (v) => text(v).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const exact = key(d.camera) && cams.find((i) => {
      const full = text(i.data.title), brand = text(i.data.brand);
      const model = brand && full.startsWith(brand + " ") ? full.slice(brand.length + 1) : full;
      return [i.fileSlug, full, model].some((n) => key(n) === key(d.camera));
    });
    // a shortened name ("Canon 80D" for "Canon EOS 80D") counts too, if it fits only one camera
    const typed = words(d.camera);
    const loose = typed.length > 1 ? cams.filter((i) => typed.every((w) => words(i.data.title).includes(w))) : [];
    const cam = exact || (loose.length === 1 ? loose[0] : null);
    return [
      ["date", plain(d.date)],
      ["location", plain(d.location)],
      ["camera", cam ? [{ text: cam.data.title, url: cam.url }] : plain(d.camera)],
      ["series", series],
    ].filter((r) => r[1].length);
  });
  eleventyConfig.addFilter("imgAlt", (file, fallback) =>
    (file && typeof file === "object" && file.alt) || fallback || ""
  );

  eleventyConfig.addGlobalData("build", () => {
    const d = new Date();
    return { date: `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}` };
  });

  return {
    dir: { input: ".", includes: "src/_includes", data: "_data", output: "_site" },
    markdownTemplateEngine: "njk",
    htmlTemplateEngine: "njk",
    templateFormats: ["md", "njk"],
    pathPrefix: process.env.PATH_PREFIX || "/",
  };
}
