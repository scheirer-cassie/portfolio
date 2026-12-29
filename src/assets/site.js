// itscass.net — the only script. No dependencies.
// 1. nav tree: [+] markers AND folder names open/close folders (remembered per visitor)
// 2. page switching without reloads: links swap the content in place, back/forward work
// 3. projects index sort + medium / theme / interactive filters, kept in the URL (?sort=old&medium=object&theme=grief&interactive=1)
// Every page is still a real file and works without it.
(function () {
  "use strict";

  var store = {
    get: function (k, area) {
      try { return JSON.parse((area || localStorage).getItem(k)); } catch (e) { return null; }
    },
    set: function (k, v, area) {
      try { (area || localStorage).setItem(k, JSON.stringify(v)); } catch (e) { /* private mode etc. */ }
    }
  };
  var session = (function () { try { return sessionStorage; } catch (e) { return null; } })();

  var NAV_KEY = "itscass.nav";
  var SORT_KEY = "itscass.sort";
  var SORTS = { "new": 1, old: 1, az: 1 };

  // ---------- 1. nav tree ----------
  // openMap: folder id → open?  Starts from what this visitor last did; folders on the
  // current page's path open automatically (except on phones, where the tree starts collapsed).
  var openMap = store.get(NAV_KEY) || {};
  var firstLoad = true;

  function folderParts(folder) {
    var btn = folder.querySelector(":scope > .row > .tog");
    return { btn: btn, kids: btn && document.getElementById(btn.getAttribute("aria-controls")) };
  }
  function setFolder(folder, open) {
    var p = folderParts(folder);
    if (!p.btn || !p.kids) return;
    p.btn.setAttribute("aria-expanded", String(open));
    p.kids.classList.toggle("closed", !open);
  }
  function remember(id, open) {
    openMap[id] = open;
    store.set(NAV_KEY, openMap);
  }
  function applyNav() {
    var narrow = window.matchMedia("(max-width: 900px)").matches;
    document.querySelectorAll(".tree .folder").forEach(function (folder) {
      var id = folder.getAttribute("data-folder");
      var current = folder.hasAttribute("data-current");
      if (current && !(firstLoad && narrow)) openMap[id] = true;
      setFolder(folder, openMap[id] === true);
    });
    firstLoad = false;
  }
  // The nav scrolls on its own (site.css). On arrival, make sure the current page's link is in view.
  function showCurrent() {
    var side = document.querySelector(".side");
    var here = side && side.querySelector(".leaves a.here");
    if (!here || !here.offsetParent || side.scrollHeight <= side.clientHeight) return;
    var s = side.getBoundingClientRect(), h = here.getBoundingClientRect();
    if (h.top < s.top || h.bottom > s.bottom) side.scrollTop += h.top - s.top - s.height / 2;
  }

  function isOpen(folder) {
    var p = folderParts(folder);
    return !!p.btn && p.btn.getAttribute("aria-expanded") === "true";
  }

  // [+] / [−] markers
  document.addEventListener("click", function (e) {
    var btn = e.target.closest(".tree .tog");
    if (!btn) return;
    var folder = btn.closest(".folder");
    var open = !isOpen(folder);
    setFolder(folder, open);
    remember(folder.getAttribute("data-folder"), open);
  });

  // Folder names (projects/, research/ …): a closed folder opens and its page loads;
  // clicking the name of the open folder you're already looking at closes it.
  function folderNameClick(a, e) {
    var folder = a.closest(".folder");
    var here = new URL(a.href, location.href).pathname === location.pathname;
    if (isOpen(folder) && here) {
      e.preventDefault();
      setFolder(folder, false);
      remember(folder.getAttribute("data-folder"), false);
      return true;
    }
    setFolder(folder, true);
    remember(folder.getAttribute("data-folder"), true);
    return false;
  }

  // ---------- sort links ----------
  function withSort(href, sort) {
    var u = new URL(href, location.href);
    if (sort && sort !== "new") u.searchParams.set("sort", sort);
    else u.searchParams.delete("sort");
    return u.pathname + u.search + u.hash;
  }
  // Links to /projects/ index pages carry the visitor's sort; going to another category drops the filters.
  function updateIndexLinks(sort) {
    document.querySelectorAll("a[data-idx]").forEach(function (a) {
      a.setAttribute("href", withSort(a.getAttribute("href"), sort));
    });
  }
  // Every page opens newest first; a chosen sort lasts only for that index page.
  function rememberedSort() {
    if (session) { try { session.removeItem(SORT_KEY); } catch (e) {} }
    return "new";
  }

  // ---------- 3. projects index ----------
  var index = null; // { render } while a projects index page is showing

  // ---------- masonry: cards keep their own height, placed left to right ----------
  // The grid has 4px rows; each card spans as many rows as it is tall, so the
  // browser drops the next card into the first column with room (row order kept).
  var ROW = 4, CARD_GAP = 20, masonryObs = null;
  function masonry() {
    if (masonryObs) { masonryObs.disconnect(); masonryObs = null; }
    var grid = document.querySelector("[data-mason]"); // project cards, or a collection's photos
    if (!grid || !window.ResizeObserver) return;
    function fit(card) {
      var h = card.getBoundingClientRect().height;
      if (h) card.style.gridRowEnd = "span " + Math.ceil((h + CARD_GAP) / ROW);
    }
    masonryObs = new ResizeObserver(function (entries) {
      entries.forEach(function (e) { fit(e.target); });
    });
    Array.prototype.forEach.call(grid.children, function (c) {
      fit(c);
      masonryObs.observe(c);
    });
    grid.classList.add("is-masonry");
  }

  // ---------- flip book: one photo at a time ----------
  // Any a[data-flip] opens the page's <dialog class="flip">; the links on the page, in order, are its pages.
  var flipAt = 0;
  function flipLinks() { return document.querySelectorAll("a[data-flip]"); }
  function flipShow(i) {
    var box = document.querySelector("dialog.flip"), links = flipLinks(), a = links[i];
    if (!box || !a) return;
    flipAt = i;
    var info = JSON.parse(a.getAttribute("data-flip"));
    var old = box.querySelector(".flipstage img"), img = document.createElement("img");
    img.alt = a.querySelector("img").alt;
    img.src = a.href;
    old.replaceWith(img); // a new element, so the last photo never lingers
    box.querySelector(".flipn").textContent = (i + 1) + " / " + links.length;
    var dl = box.querySelector(".flipmeta");
    dl.textContent = "";
    info.forEach(function (r) {
      var row = document.createElement("div"), dt = document.createElement("dt"), dd = document.createElement("dd");
      dt.textContent = r[0];
      r[1].forEach(function (v, n) {
        var el = v.url ? document.createElement("a") : document.createElement("span");
        el.textContent = v.text;
        if (v.url) el.href = v.url;
        if (n) dd.appendChild(document.createTextNode(", "));
        dd.appendChild(el);
      });
      row.appendChild(dt); row.appendChild(dd); dl.appendChild(row);
    });
    // aria-disabled, not disabled: keyboard focus stays on the button at either end
    box.querySelector('[data-flip-go="-1"]').setAttribute("aria-disabled", String(i === 0));
    box.querySelector('[data-flip-go="1"]').setAttribute("aria-disabled", String(i === links.length - 1));
    [i + 1, i - 1].forEach(function (n) { if (links[n]) new Image().src = links[n].href; });
  }
  function flipPlace() { // the book starts where the content column does
    var box = document.querySelector("dialog.flip"), col = document.querySelector(".content");
    if (box && col) box.style.setProperty("--flip-left", Math.max(0, col.getBoundingClientRect().left - 28) + "px");
  }
  function flipGo(d) { if (flipLinks()[flipAt + d]) flipShow(flipAt + d); }
  document.addEventListener("click", function (e) {
    var box = document.querySelector("dialog.flip");
    if (!box || !box.showModal) return;
    var a = e.target.closest("a[data-flip]"), go = e.target.closest("[data-flip-go]");
    if (a) {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // new tab etc. still work
      e.preventDefault();
      flipShow(Array.prototype.indexOf.call(flipLinks(), a));
      // Beside the nav it covers only the content, so it isn't modal: the nav keeps working.
      // Whatever it covers is switched off until it closes. On narrow screens it fills the window.
      var wide = window.matchMedia("(min-width: 901px)").matches;
      var under = wide ? Array.prototype.filter.call(box.parentNode.children, function (c) { return c !== box; }) : [];
      flipPlace();
      under.forEach(function (c) { c.inert = true; });
      if (wide) box.show(); else box.showModal();
      box.addEventListener("close", function () {
        under.forEach(function (c) { c.inert = false; });
        var last = flipLinks()[flipAt]; // land on the photo you were looking at
        if (last) { last.focus({ preventScroll: true }); last.scrollIntoView({ block: "center" }); }
      }, { once: true });
    } else if (go) flipGo(Number(go.getAttribute("data-flip-go")));
    else if (e.target.closest("[data-flip-close]")) box.close();
    else if (box.open) { // this page's own nav link goes back to the grid
      var here = e.target.closest(".side a[href]");
      if (here && here.pathname === location.pathname && !e.metaKey && !e.ctrlKey && !e.shiftKey) box.close();
    }
  });
  window.addEventListener("resize", flipPlace);
  document.addEventListener("keydown", function (e) {
    var box = document.querySelector("dialog.flip[open]");
    if (!box || e.altKey || e.metaKey || e.ctrlKey) return;
    if (e.key === "Escape") { e.preventDefault(); box.close(); return; }
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); flipGo(e.key === "ArrowRight" ? 1 : -1); }
  });
  var flipX = null, flipY = 0;
  document.addEventListener("touchstart", function (e) {
    flipX = e.touches.length === 1 && e.target.closest("dialog.flip") ? e.touches[0].clientX : null;
    flipY = e.touches[0].clientY;
  }, { passive: true });
  document.addEventListener("touchend", function (e) {
    if (flipX === null) return;
    var dx = e.changedTouches[0].clientX - flipX, dy = e.changedTouches[0].clientY - flipY;
    flipX = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy)) flipGo(dx < 0 ? 1 : -1);
  });

  // ---------- collections: cards or table (?view=table) ----------
  function showView() {
    var btns = document.querySelectorAll("[data-view]");
    if (!btns.length) return;
    var view = new URLSearchParams(location.search).get("view") === "table" ? "table" : "cards";
    btns.forEach(function (b) { b.setAttribute("aria-pressed", String(b.getAttribute("data-view") === view)); });
    document.querySelectorAll("[data-pane]").forEach(function (p) { p.hidden = p.getAttribute("data-pane") !== view; });
    sortTable();
  }
  // table headings sort it: ?by=<column>, plus &dir=desc for the reverse. Blanks always go last.
  function colName(btn) { return btn.textContent.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-"); }
  function sortTable() {
    var body = document.querySelector(".sheet tbody");
    if (!body) return;
    var q = new URLSearchParams(location.search);
    var desc = q.get("dir") === "desc", col = -1;
    document.querySelectorAll(".sheet .colsort").forEach(function (b) {
      var th = b.closest("th"), on = colName(b) === q.get("by");
      if (on) { col = th.cellIndex; th.setAttribute("aria-sort", desc ? "descending" : "ascending"); }
      else th.removeAttribute("aria-sort");
    });
    var rows = Array.prototype.slice.call(body.rows);
    rows.forEach(function (r, i) { if (r._at === undefined) r._at = i; }); // the page's own order
    rows.sort(function (a, b) {
      if (col < 0) return a._at - b._at;
      var x = a.cells[col], y = b.cells[col];
      var xt = x.textContent.trim(), yt = y.textContent.trim();
      if (!xt || !yt) return (xt ? 0 : 1) - (yt ? 0 : 1) || a._at - b._at;
      var xk = x.getAttribute("data-key"), yk = y.getAttribute("data-key");
      if ((xk === null) !== (yk === null)) return xk === null ? 1 : -1; // "gift" goes after the prices
      var d = xk !== null ? xk - yk : xt.localeCompare(yt, undefined, { numeric: true, sensitivity: "base" });
      return (desc ? -d : d) || a._at - b._at;
    });
    rows.forEach(function (r) { body.appendChild(r); });
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest(".colsort");
    if (!b) return;
    var flip = b.closest("th").getAttribute("aria-sort") === "ascending";
    history.replaceState(null, "", location.pathname + "?view=table&by=" + colName(b) + (flip ? "&dir=desc" : ""));
    sortTable();
  });
  document.addEventListener("click", function (e) {
    var b = e.target.closest("[data-view]");
    if (!b || b.getAttribute("aria-pressed") === "true") return;
    history.pushState(null, "", location.pathname + (b.getAttribute("data-view") === "table" ? "?view=table" : ""));
    showView();
  });

  function initIndex() {
    index = null;
    showView();
    var grid = document.getElementById("cards");
    masonry();
    if (!grid) { updateIndexLinks(rememberedSort()); return; }

    var select = document.getElementById("kw");
    var mselect = document.getElementById("md");
    var inter = document.getElementById("inter");
    var sortBtns = Array.prototype.slice.call(document.querySelectorAll("[data-sort]"));
    var empty = document.getElementById("empty");
    var status = document.getElementById("status");
    var pathKw = document.getElementById("path-kw");
    var baseTitle = document.title;
    var validKw = {};
    Array.prototype.forEach.call(select.options, function (o) { if (o.value) validKw[o.value] = o.text; });
    var validMd = {};
    Array.prototype.forEach.call(mselect.options, function (o) { if (o.value) validMd[o.value] = o.text; });

    var cards = Array.prototype.map.call(grid.querySelectorAll(".readme"), function (el) {
      return {
        el: el,
        start: Number(el.getAttribute("data-start")) || 0,
        ongoing: el.hasAttribute("data-ongoing") ? 1 : 0,
        title: el.getAttribute("data-title") || "",
        kw: el.getAttribute("data-theme") || "",
        it: el.hasAttribute("data-interactive"),
        md: el.getAttribute("data-medium") || ""
      };
    });
    var byTitle = function (a, b) { return a.title.localeCompare(b.title); };
    var compare = {
      "new": function (a, b) { return b.ongoing - a.ongoing || b.start - a.start || byTitle(a, b); },
      old: function (a, b) { return a.start - b.start || byTitle(a, b); },
      az: byTitle
    };

    function readState() {
      var q = new URLSearchParams(location.search);
      var sort = q.get("sort");
      if (!SORTS[sort]) sort = "new";
      var kw = (q.get("theme") || q.get("kw") || "").toLowerCase();
      if (!validKw[kw]) kw = "";
      var md = (q.get("medium") || "").toLowerCase();
      if (!validMd[md]) md = "";
      return { sort: sort, kw: kw, md: md, it: q.get("interactive") === "1" };
    }

    function render() {
      var s = readState();
      var shown = 0;
      cards.slice().sort(compare[s.sort]).forEach(function (c) {
        grid.appendChild(c.el);
        var match = (!s.kw || c.kw.indexOf("|" + s.kw + "|") !== -1) &&
          (!s.md || c.md.indexOf("|" + s.md + "|") !== -1) &&
          (!s.it || c.it);
        c.el.hidden = !match;
        if (match) shown++;
      });
      empty.hidden = shown > 0;
      select.value = s.kw;
      mselect.value = s.md;
      inter.setAttribute("aria-pressed", String(s.it));
      sortBtns.forEach(function (b) {
        b.setAttribute("aria-pressed", String(b.getAttribute("data-sort") === s.sort));
      });
      var tags = [s.md, s.it ? "interactive" : "", s.kw].filter(Boolean).map(function (t) { return "#" + t; }).join(" ");
      pathKw.textContent = tags;
      document.title = tags ? tags + " · " + baseTitle : baseTitle;
      status.textContent = shown + (shown === 1 ? " project" : " projects") +
        (s.md ? " in " + validMd[s.md] : "") + (s.it ? ", interactive" : "") + (s.kw ? " about " + validKw[s.kw] : "");
      updateIndexLinks(s.sort);
    }

    function go(change) {
      var s = readState();
      var next = { sort: change.sort || s.sort, kw: "kw" in change ? change.kw : s.kw, md: "md" in change ? change.md : s.md, it: "it" in change ? change.it : s.it };
      var q = new URLSearchParams();
      if (next.sort !== "new") q.set("sort", next.sort);
      if (next.md) q.set("medium", next.md);
      if (next.it) q.set("interactive", "1");
      if (next.kw) q.set("theme", next.kw);
      var qs = q.toString();
      // a keyword keeps the current category page
      history.pushState(null, "", location.pathname + (qs ? "?" + qs : ""));
      render();
    }

    select.addEventListener("change", function () { go({ kw: select.value }); });
    mselect.addEventListener("change", function () { go({ md: mselect.value }); });
    inter.addEventListener("click", function () { go({ it: inter.getAttribute("aria-pressed") !== "true" }); });
    sortBtns.forEach(function (b) {
      b.addEventListener("click", function () { go({ sort: b.getAttribute("data-sort") }); });
    });

    rememberedSort(); // clears any sort saved by older versions of the site
    render();
    index = { render: render };
  }

  // ---------- 2. page switching without reloads ----------
  var shownPath = location.pathname;
  var loading = 0;

  function sameSiteLink(a, e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
    if (a.target && a.target !== "_self") return false;
    if (a.hasAttribute("download")) return false;
    var u = new URL(a.href, location.href);
    if (u.origin !== location.origin) return false;
    if (/\.(xml|pdf|jpe?g|png|webp|gif|zip)$/i.test(u.pathname)) return false;
    if (u.pathname === location.pathname && u.search === location.search && u.hash) return false; // in-page anchor
    return u;
  }

  function load(url, push) {
    var ticket = ++loading;
    document.documentElement.classList.add("is-loading");
    return fetch(url.href, { headers: { Accept: "text/html" } })
      .then(function (res) {
        if (!res.ok || (res.headers.get("content-type") || "").indexOf("text/html") === -1) throw new Error("not a page");
        return res.text();
      })
      .then(function (html) {
        if (ticket !== loading) return; // a newer click won
        var doc = new DOMParser().parseFromString(html, "text/html");
        var newMain = doc.getElementById("main");
        var newSide = doc.querySelector(".side");
        var oldMain = document.getElementById("main");
        var oldSide = document.querySelector(".side");
        if (!newMain || !newSide || !oldMain || !oldSide) throw new Error("unexpected page");

        if (push) history.pushState(null, "", url.pathname + url.search + url.hash);
        document.title = doc.title;
        var desc = doc.querySelector('meta[name="description"]');
        var myDesc = document.querySelector('meta[name="description"]');
        if (desc && myDesc) myDesc.setAttribute("content", desc.getAttribute("content"));

        var navScroll = oldSide.scrollTop;
        oldSide.replaceWith(document.importNode(newSide, true));
        oldMain.replaceWith(document.importNode(newMain, true));
        shownPath = location.pathname;

        applyNav();
        document.querySelector(".side").scrollTop = navScroll; // the new nav keeps its place
        showCurrent();
        initIndex();

        if (url.hash && document.getElementById(url.hash.slice(1))) {
          document.getElementById(url.hash.slice(1)).scrollIntoView();
        } else if (push) {
          window.scrollTo(0, 0);
        }
        // move keyboard / screen-reader focus to the new content
        var main = document.getElementById("main");
        main.setAttribute("tabindex", "-1");
        main.focus({ preventScroll: true });
      })
      .catch(function () {
        // anything odd (404, network): fall back to a normal page load
        location.href = url.href;
      })
      .then(function () {
        if (ticket === loading) document.documentElement.classList.remove("is-loading");
      });
  }

  document.addEventListener("click", function (e) {
    var a = e.target.closest("a[href]");
    if (!a) return;
    var u = sameSiteLink(a, e);
    if (!u) return;
    if (a.closest(".tree .folder > .row") && folderNameClick(a, e)) return;
    e.preventDefault();
    if (u.pathname === location.pathname && u.search === location.search) {
      window.scrollTo(0, 0);
      return;
    }
    load(u, true);
  });

  window.addEventListener("popstate", function () {
    if (location.pathname === shownPath) {
      showView();
      if (index) index.render(); // only the filters in the query changed
      return;
    }
    load(new URL(location.href), false);
  });

  if ("scrollRestoration" in history) history.scrollRestoration = "auto";

  applyNav();
  showCurrent();
  initIndex();
})();
