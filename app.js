(function () {
  const DATA = window.INORG_DATA || { chapters: [], flashcards: [], questions: [] };
  const CHAPTERS = DATA.chapters || [];
  const CHAPTER_MAP = Object.fromEntries(CHAPTERS.map((c) => [c.id, c]));
  const ALL_QS = DATA.questions || [];
  const ALL_FCS = DATA.flashcards || [];

  const TYPE_ORDER = ["mcq", "tf", "fill", "calc"];
  const TYPE_META = {
    mcq: {
      label: "单项选择题",
      short: "单选",
      icon: "🔘",
      desc: "4 选 1 极速刷题，支持 A–D / 1–4 快捷键，逐项剖析全部错因并自动收录错题。",
    },
    tf: {
      label: "判断题",
      short: "判断",
      icon: "⚖️",
      desc: "支持 T/F 或 1/2 快速判别，精准定位原句限定词/条件谬误并给出严谨表述。",
    },
    fill: {
      label: "交互式填空题",
      short: "填空",
      icon: "✏️",
      desc: "句内嵌入式填空框，支持「智能模糊判分 + 首字提示」与「点击挖空背诵」双模式。",
    },
    calc: {
      label: "计算 / 命名 / 配平大题",
      short: "计算大题",
      icon: "🧮",
      desc: "内置草稿区与分步采分自检清单，按公式条件 → 单位代入 → 有效数字严谨精析。",
    },
  };

  const EXAM_META = [
    { key: "exam1", title: "期末经典真题一", sub: "NWAFU 本科期末真题卷（一）" },
    { key: "exam2", title: "期末经典真题二", sub: "NWAFU 本科期末真题卷（二）" },
    { key: "exam3", title: "期末经典真题三", sub: "NWAFU 本科期末真题卷（三）" },
    { key: "exam4", title: "期末经典真题四", sub: "NWAFU 本科期末真题卷（四）" },
  ];

  const VIEW_TITLES = {
    dashboard: "复习总览大厅",
    knowledge: "全面知识点精讲（与题库独立）",
    practice: "分章分型刷题实战",
    exam: "期末真题模拟考场",
    flashcard: "核心概念与必背公式闪卡",
    mistakes: "错题本与重点收藏",
  };

  const STORAGE_KEY = "nwafu_inorg_chem_v1";
  let state = loadState();

  // Navigation & filter state
  let currentView = "dashboard";
  let activeKpChapterId = CHAPTERS[0] ? CHAPTERS[0].id : "";
  let kpImportanceFilter = "all"; // all | must | high
  let searchKeyword = "";

  // Practice state
  let practiceFilters = { chapter: "all", type: "all", source: "all", status: "all" };
  let practiceList = [...ALL_QS];
  let practiceIdx = 0;
  let sessionObjAns = {};
  let sessionFillDraft = {};
  let sessionFillGraded = {};
  let sessionFillHinted = {};
  let sessionFillCloak = {};
  let sessionCalcRevealed = new Set();
  let sessionCalcSteps = {};
  let sessionScratch = {};

  // Flashcard state
  let fcList = [...ALL_FCS];
  let fcIdx = 0;
  let fcFlipped = false;

  // Mistakes subtab
  let activeMistakeSub = "mistakes";

  // Mock Exam state
  let activeExam = null;
  let examTimer = null;

  /* ===== Persistence ===== */
  function defaultState() {
    return {
      kpDone: [],
      fcDone: [],
      mastered: [],
      mistakes: [],
      bookmarks: [],
      objStats: { answered: {} },
      theme: "light",
      fillMode: "input",
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        return {
          kpDone: Array.isArray(p.kpDone) ? p.kpDone : [],
          fcDone: Array.isArray(p.fcDone) ? p.fcDone : [],
          mastered: Array.isArray(p.mastered) ? p.mastered : [],
          mistakes: Array.isArray(p.mistakes) ? p.mistakes : [],
          bookmarks: Array.isArray(p.bookmarks) ? p.bookmarks : [],
          objStats: p.objStats && p.objStats.answered ? p.objStats : { answered: {} },
          theme: p.theme === "dark" ? "dark" : "light",
          fillMode: p.fillMode === "cloak" ? "cloak" : "input",
        };
      }
    } catch (_) {}
    return defaultState();
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {}
    updateGlobalCounters();
  }

  /* ===== Utilities ===== */
  function escHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // Safely render markdown-like prose while preserving KaTeX $...$ and $$...$$ intact
  function renderRichText(text, isExplanation) {
    if (!text) return "";
    const raw = String(text).replace(/\r\n?/g, "\n").trim();
    // Temporarily protect math blocks so ** or _ inside math are never touched
    const mathTokens = [];
    const protectedText = raw.replace(/\$\$[\s\S]+?\$\$|\$(?:\\.|[^$\n])+?\$/g, (m) => {
      const idx = mathTokens.length;
      mathTokens.push(m);
      return `@@MATH_${idx}@@`;
    });

    const formatInline = (line) => {
      let s = escHtml(line);
      if (isExplanation) {
        s = s.replace(/【([^】]+)】/g, '<span class="explain-block-tag">【$1】</span>');
      }
      s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
      s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
      return s.replace(/@@MATH_(\d+)@@/g, (_, i) => escHtml(mathTokens[Number(i)]));
    };

    const lines = protectedText.split("\n");
    let html = "";
    let inUl = false;

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        if (inUl) { html += "</ul>"; inUl = false; }
        continue;
      }
      if (/^[-•·]\s+/.test(trimmed)) {
        if (!inUl) { html += "<ul>"; inUl = true; }
        html += `<li>${formatInline(trimmed.replace(/^[-•·]\s+/, ""))}</li>`;
      } else {
        if (inUl) { html += "</ul>"; inUl = false; }
        html += `<p>${formatInline(trimmed)}</p>`;
      }
    }
    if (inUl) html += "</ul>";
    return html;
  }

  function renderInlineText(text) {
    if (!text) return "";
    const mathTokens = [];
    const protectedText = String(text).replace(/\$\$[\s\S]+?\$\$|\$(?:\\.|[^$\n])+?\$/g, (m) => {
      const idx = mathTokens.length;
      mathTokens.push(m);
      return `@@MATH_${idx}@@`;
    });
    let s = escHtml(protectedText)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\n/g, "<br>");
    return s.replace(/@@MATH_(\d+)@@/g, (_, i) => escHtml(mathTokens[Number(i)]));
  }

  function typesetMath(el) {
    const target = el || document.getElementById("mainContent");
    if (!target) return;
    if (typeof window.renderMathInElement === "function") {
      try {
        window.renderMathInElement(target, {
          delimiters: [
            { left: "$$", right: "$$", display: true },
            { left: "$", right: "$", display: false },
          ],
          throwOnError: false,
          strict: false,
        });
      } catch (_) {}
    } else {
      setTimeout(() => typesetMath(target), 160);
    }
  }

  function normalizeFill(val) {
    const supMap = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9", "⁺": "+", "⁻": "-", "₀": "0", "₁": "1", "₂": "2", "₃": "3", "₄": "4", "₅": "5", "₆": "6", "₇": "7", "₈": "8", "₉": "9" };
    return String(val ?? "")
      .trim()
      .toLowerCase()
      .replace(/\$/g, "")
      .replace(/\\text\{([^}]*)\}/g, "$1")
      .replace(/\\cdot/g, "·")
      .replace(/\\times/g, "x")
      .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻₀₁₂₃₄₅₆₇₈₉]/g, (c) => supMap[c] || c)
      .replace(/[（]/g, "(")
      .replace(/[）]/g, ")")
      .replace(/[，,]/g, ",")
      .replace(/[；;]/g, ";")
      .replace(/[：:]/g, ":")
      .replace(/[−–—]/g, "-")
      .replace(/[×\*]/g, "x")
      .replace(/\s+/g, "");
  }

  function isFillCorrect(userVal, blankObj) {
    const u = normalizeFill(userVal);
    if (!u) return false;
    const candidates = [blankObj.answer, ...(blankObj.aliases || [])].map(normalizeFill);
    return candidates.includes(u);
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2400);
  }

  function totalKpSections() {
    return CHAPTERS.reduce((sum, c) => sum + (c.sections ? c.sections.length : 0), 0);
  }

  function applyTheme() {
    document.documentElement.setAttribute("data-theme", state.theme);
    const btn = document.getElementById("themeToggle");
    if (btn) btn.textContent = state.theme === "dark" ? "☀️" : "🌙";
  }

  /* ===== Global Counters ===== */
  function updateGlobalCounters() {
    const totalSections = totalKpSections();
    const kpPct = totalSections ? Math.round((state.kpDone.length / totalSections) * 100) : 0;
    const qPct = ALL_QS.length ? Math.round((state.mastered.length / ALL_QS.length) * 100) : 0;

    setText("navChapterBadge", CHAPTERS.length);
    setText("navFlashBadge", ALL_FCS.length);
    setText("navTotalBadge", ALL_QS.length);
    setText("navMistakeBadge", state.mistakes.length);

    setText("sidebarKpText", `${kpPct}%`);
    setStyle("sidebarKpFill", "width", `${kpPct}%`);
    setText("sidebarProgressText", `${qPct}%`);
    setStyle("sidebarProgressFill", "width", `${qPct}%`);

    setText("statKp", `${state.kpDone.length} / ${totalSections}`);
    setText("statKpSub", `${CHAPTERS.length} 大章节 · 知识打卡 ${kpPct}%`);
    setText("statTotal", `${state.mastered.length} / ${ALL_QS.length}`);
    setText("statMasteredPct", `题库总掌握度 ${qPct}%`);

    const ansEntries = Object.values(state.objStats.answered || {});
    const correctCount = ansEntries.filter(Boolean).length;
    setText("statAccuracy", ansEntries.length ? `${Math.round((correctCount / ansEntries.length) * 100)}%` : "--");
    setText("statObjDone", `已判分 ${ansEntries.length} 道客观题（对 ${correctCount}）`);

    setText("statMistakes", state.mistakes.length);
    setText("statBookmarks", `已收藏 ${state.bookmarks.length} 题`);
  }

  function setText(id, val) {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  }
  function setStyle(id, prop, val) {
    const el = document.getElementById(id);
    if (el) el.style[prop] = val;
  }

  /* ===== View Switching ===== */
  function switchView(viewName) {
    currentView = viewName;
    document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
    const target = document.getElementById(`view-${viewName}`);
    if (target) target.classList.add("active");

    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });

    setText("pageHeading", VIEW_TITLES[viewName] || "无机及分析化学");
    const backBtn = document.getElementById("topbarBackBtn");
    if (backBtn) backBtn.style.display = viewName === "dashboard" ? "none" : "inline-flex";

    closeMobileSidebar();

    if (viewName === "dashboard") renderDashboard();
    else if (viewName === "knowledge") renderKnowledgeView();
    else if (viewName === "practice") { applyPracticeFilters(); renderPracticeStage(); }
    else if (viewName === "exam") renderExamView();
    else if (viewName === "flashcard") { applyFlashcardFilters(); renderFlashcardStage(); }
    else if (viewName === "mistakes") renderMistakesView();

    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function closeMobileSidebar() {
    document.getElementById("sidebar")?.classList.remove("open");
    document.getElementById("sidebarBackdrop")?.classList.remove("open");
  }

  /* ===== View 1: Dashboard ===== */
  function renderDashboard() {
    updateGlobalCounters();

    // Exam Quick Launch
    const examGrid = document.getElementById("dashboardExamGrid");
    if (examGrid) {
      examGrid.innerHTML = EXAM_META.map((em) => {
        const qs = ALL_QS.filter((q) => q.source === em.key);
        const done = qs.filter((q) => state.mastered.includes(q.id)).length;
        const calcCnt = qs.filter((q) => q.type === "calc").length;
        return `
          <div class="exam-quick-card">
            <span class="split-badge blue">期末原卷</span>
            <h4>${em.title}</h4>
            <div class="exam-quick-meta">共 ${qs.length} 题（含 ${calcCnt} 道计算大题） · 已掌握 ${done}/${qs.length}</div>
            <div class="exam-quick-btns">
              <button class="btn-soft-sm" data-action="practice-exam" data-exam="${em.key}">✏️ 逐题精刷</button>
              <button class="btn-primary-sm" data-action="mock-exam" data-exam="${em.key}">🧪 模拟考</button>
            </div>
          </div>
        `;
      }).join("");
    }

    // Type Hub Grid
    const typeGrid = document.getElementById("dashboardTypeGrid");
    if (typeGrid) {
      typeGrid.innerHTML = TYPE_ORDER.map((t) => {
        const m = TYPE_META[t];
        const cnt = ALL_QS.filter((q) => q.type === t).length;
        return `
          <div class="type-card" data-action="practice-type" data-type="${t}">
            <div class="type-card-top">
              <span class="type-card-icon">${m.icon}</span>
              <span class="type-card-count">${cnt} 题</span>
            </div>
            <h4>${m.label}</h4>
            <p>${m.desc}</p>
          </div>
        `;
      }).join("");
    }

    // 10-Chapter Dual Matrix
    const matrix = document.getElementById("dashboardChapterMatrix");
    if (matrix) {
      matrix.innerHTML = CHAPTERS.map((ch) => {
        const secs = ch.sections || [];
        const kpDone = secs.filter((s) => state.kpDone.includes(s.id)).length;
        const chQs = ALL_QS.filter((q) => q.chapterId === ch.id);
        const qDone = chQs.filter((q) => state.mastered.includes(q.id)).length;
        return `
          <div class="chapter-card">
            <div class="chapter-card-head">
              <div>
                <span class="chapter-num-tag">${escHtml(ch.num)} · ${escHtml(ch.part || "")}</span>
                <h4>${escHtml(ch.title)}</h4>
              </div>
              <span class="chapter-hours">${ch.hours || 0} 学时</span>
            </div>
            <div class="chapter-weight">🔥 ${escHtml(ch.examWeight || "重点章节")}</div>
            <p class="chapter-summary">${renderInlineText(ch.summary || "")}</p>
            <div class="chapter-card-stats">
              <span>📚 考点 ${kpDone}/${secs.length}</span>
              <span>📐 公式 ${(ch.formulas || []).length} 条</span>
              <span>✏️ 题目 ${qDone}/${chQs.length}</span>
            </div>
            <div class="chapter-card-actions">
              <button class="btn-primary-sm" data-action="open-kp" data-ch="${ch.id}">📚 看本章知识点</button>
              <button class="btn-emerald-sm" data-action="open-q" data-ch="${ch.id}">✏️ 刷本章题库 (${chQs.length})</button>
            </div>
          </div>
        `;
      }).join("");
    }

    typesetMath(document.getElementById("view-dashboard"));
  }

  /* ===== View 2: Dedicated Knowledge Center ===== */
  function renderKnowledgeView() {
    const toc = document.getElementById("kpTocList");
    const main = document.getElementById("kpMain");
    if (!toc || !main) return;

    // Group chapters by part
    let lastPart = "";
    let tocHtml = "";
    for (const ch of CHAPTERS) {
      if (ch.part && ch.part !== lastPart) {
        lastPart = ch.part;
        tocHtml += `<div class="kp-part-title">${escHtml(ch.part)}</div>`;
      }
      const secs = ch.sections || [];
      const done = secs.filter((s) => state.kpDone.includes(s.id)).length;
      const active = ch.id === activeKpChapterId ? "active" : "";
      tocHtml += `
        <button class="kp-toc-btn ${active}" data-kp-ch="${ch.id}">
          <div class="kp-toc-row">
            <span class="kp-toc-name">${escHtml(ch.num)} ${escHtml(ch.title)}</span>
            <span class="kp-toc-prog">${done}/${secs.length}</span>
          </div>
          <div class="kp-toc-sub">${ch.hours}学时 · ${(ch.formulas || []).length}公式</div>
        </button>
      `;
    }
    toc.innerHTML = tocHtml;

    // Search mode inside knowledge view
    if (searchKeyword.trim()) {
      const kw = searchKeyword.trim().toLowerCase();
      const hits = [];
      for (const ch of CHAPTERS) {
        for (const sec of ch.sections || []) {
          const blob = [ch.title, sec.title, sec.body, ...(sec.pitfalls || [])].join(" ").toLowerCase();
          if (blob.includes(kw)) hits.push({ ch, sec });
        }
      }
      main.innerHTML = `
        <div class="kp-chapter-banner">
          <div class="kp-banner-top">
            <div>
              <h2 class="kp-banner-title">🔍 知识点检索：「${escHtml(searchKeyword.trim())}」</h2>
              <div class="kp-banner-meta"><span class="meta-chip blue">共匹配 ${hits.length} 条考点</span></div>
            </div>
            <button class="btn-soft-sm" id="btnClearKpSearch">清除搜索返回章节</button>
          </div>
        </div>
        ${hits.length ? hits.map(({ ch, sec }) => renderKpSectionCard(sec, ch)).join("") : `<div class="empty-state"><h3>未在知识点中找到「${escHtml(searchKeyword.trim())}」</h3><p>试试更换关键词，或切换到「分章分型刷题」搜索题库。</p></div>`}
      `;
      typesetMath(main);
      return;
    }

    const ch = CHAPTER_MAP[activeKpChapterId] || CHAPTERS[0];
    if (!ch) {
      main.innerHTML = `<div class="empty-state"><h3>暂无章节数据</h3></div>`;
      return;
    }

    const chIdx = CHAPTERS.findIndex((c) => c.id === ch.id);
    const prevCh = chIdx > 0 ? CHAPTERS[chIdx - 1] : null;
    const nextCh = chIdx < CHAPTERS.length - 1 ? CHAPTERS[chIdx + 1] : null;
    const chQsCount = ALL_QS.filter((q) => q.chapterId === ch.id).length;

    const allSecs = ch.sections || [];
    const filteredSecs = allSecs.filter((s) => {
      if (kpImportanceFilter === "must") return s.importance === "must";
      if (kpImportanceFilter === "high") return s.importance === "must" || s.importance === "high";
      return true;
    });
    const doneCnt = allSecs.filter((s) => state.kpDone.includes(s.id)).length;

    const formulasHtml = (ch.formulas && ch.formulas.length)
      ? `
        <div class="formula-card">
          <div class="formula-card-head">
            <h3>📐 本章核心公式速查卡（${ch.formulas.length} 条）</h3>
            <span class="meta-chip blue">重点记忆公式与使用条件</span>
          </div>
          <div class="formula-grid">
            ${ch.formulas.map((f) => `
              <div class="formula-item">
                <div class="formula-name">${escHtml(f.name)}</div>
                <div class="formula-expr">${escHtml(f.expr)}</div>
                ${f.note ? `<div class="formula-note">${renderInlineText(f.note)}</div>` : ""}
              </div>
            `).join("")}
          </div>
        </div>
      ` : "";

    main.innerHTML = `
      <div class="kp-chapter-banner">
        <div class="kp-banner-top">
          <div>
            <div class="kp-banner-meta">
              <span class="meta-chip blue">${escHtml(ch.part || "")}</span>
              <span class="meta-chip">${ch.hours} 学时</span>
              <span class="meta-chip amber">🔥 ${escHtml(ch.examWeight || "")}</span>
              <span class="meta-chip">本章节已打卡 ${doneCnt}/${allSecs.length}</span>
            </div>
            <h2 class="kp-banner-title" style="margin-top:8px;">${escHtml(ch.num)} · ${escHtml(ch.title)}</h2>
          </div>
          <button class="btn-emerald-sm" data-action="open-q" data-ch="${ch.id}">✏️ 前往刷本章题库 (${chQsCount})</button>
        </div>
        <p class="rich-text" style="color:var(--text-muted);">${renderInlineText(ch.summary || "")}</p>
        <div class="syllabus-box">
          ${ch.mustKnow && ch.mustKnow.length ? `
            <div class="must-know-box">
              <h4>🔥 本章 2025 考纲必考与抓重点清单</h4>
              <ul>${ch.mustKnow.map((item) => `<li>${renderInlineText(item)}</li>`).join("")}</ul>
            </div>
          ` : ""}
          ${ch.selfStudyNote ? `
            <div class="self-study-box">
              <strong>ℹ️ 2025.9.22 教学说明 · 自学/免考范围：</strong>${renderInlineText(ch.selfStudyNote)}
            </div>
          ` : ""}
        </div>
      </div>

      ${formulasHtml}

      ${filteredSecs.length
        ? filteredSecs.map((sec) => renderKpSectionCard(sec, null)).join("")
        : `<div class="empty-state"><h3>当前筛选条件下暂无考点</h3><p>点击左侧「全部考点」查看本章完整内容。</p></div>`
      }

      <div class="kp-bottom-nav">
        <button class="btn-nav" ${prevCh ? `data-kp-ch="${prevCh.id}"` : "disabled"}>
          ${prevCh ? `← 上一章：${escHtml(prevCh.num)} ${escHtml(prevCh.title)}` : "已是第一章"}
        </button>
        <button class="btn-emerald-sm" data-action="open-q" data-ch="${ch.id}">学完本章？去刷 ${chQsCount} 道配套题 →</button>
        <button class="btn-nav primary" ${nextCh ? `data-kp-ch="${nextCh.id}"` : "disabled"}>
          ${nextCh ? `下一章：${escHtml(nextCh.num)} ${escHtml(nextCh.title)} →` : "已是最后一章"}
        </button>
      </div>
    `;

    typesetMath(main);
  }

  function renderKpSectionCard(sec, parentCh) {
    const isDone = state.kpDone.includes(sec.id);
    const imp = sec.importance || "normal";
    const impLabel = imp === "must" ? "🔥 核心必考" : imp === "high" ? "⭐ 高频重点" : "📖 基础理解";
    const tableHtml = sec.table && sec.table.headers && sec.table.rows
      ? `
        <div class="kp-table-wrap">
          <table class="kp-table">
            <thead><tr>${sec.table.headers.map((h) => `<th>${renderInlineText(h)}</th>`).join("")}</tr></thead>
            <tbody>
              ${sec.table.rows.map((r) => `<tr>${r.map((cell) => `<td>${renderInlineText(cell)}</td>`).join("")}</tr>`).join("")}
            </tbody>
          </table>
        </div>
      ` : "";
    const pitfallHtml = sec.pitfalls && sec.pitfalls.length
      ? `
        <div class="pitfall-box">
          <div class="pitfall-box-title">⚠️ 考场易错点与严谨辨析</div>
          <ul>${sec.pitfalls.map((p) => `<li>${renderInlineText(p)}</li>`).join("")}</ul>
        </div>
      ` : "";

    return `
      <article class="kp-section-card imp-${imp} ${isDone ? "done" : ""}">
        <div class="kp-sec-head">
          <div class="kp-sec-title-wrap">
            ${parentCh ? `<span class="chapter-num-tag" style="margin:0;">${escHtml(parentCh.num)} ${escHtml(parentCh.title)}</span>` : ""}
            <span class="imp-badge ${imp}">${impLabel}</span>
            <h3 class="kp-sec-title">${renderInlineText(sec.title)}</h3>
          </div>
          <button class="kp-check-btn ${isDone ? "checked" : ""}" data-toggle-kp="${sec.id}">
            ${isDone ? "✓ 已掌握考点" : "○ 打卡本考点"}
          </button>
        </div>
        <div class="rich-text">${renderRichText(sec.body, false)}</div>
        ${tableHtml}
        ${pitfallHtml}
      </article>
    `;
  }

  /* ===== View 3: Dedicated Question Bank Practice ===== */
  function populateFilterDropdowns() {
    const chOptions = `<option value="all">全部 10 章 (${ALL_QS.length} 题)</option>` + CHAPTERS.map((c) => {
      const cnt = ALL_QS.filter((q) => q.chapterId === c.id).length;
      return `<option value="${c.id}">${escHtml(c.num)} ${escHtml(c.title)} (${cnt})</option>`;
    }).join("");
    const fCh = document.getElementById("filterChapter");
    if (fCh) fCh.innerHTML = chOptions;

    const fcCh = document.getElementById("fcChapterFilter");
    if (fcCh) {
      fcCh.innerHTML = `<option value="all">全部章节 (${ALL_FCS.length} 张)</option>` + CHAPTERS.map((c) => {
        const cnt = ALL_FCS.filter((f) => f.chapterId === c.id).length;
        return `<option value="${c.id}">${escHtml(c.num)} ${escHtml(c.title)} (${cnt})</option>`;
      }).join("");
    }
  }

  function applyPracticeFilters(preserveId) {
    const kw = searchKeyword.trim().toLowerCase();
    practiceList = ALL_QS.filter((q) => {
      if (practiceFilters.chapter !== "all" && q.chapterId !== practiceFilters.chapter) return false;
      if (practiceFilters.type !== "all" && q.type !== practiceFilters.type) return false;
      if (practiceFilters.source !== "all" && q.source !== practiceFilters.source) return false;
      if (practiceFilters.status === "must" && !q.isMustExam) return false;
      if (practiceFilters.status === "unmastered" && state.mastered.includes(q.id)) return false;
      if (practiceFilters.status === "mistakes" && !state.mistakes.includes(q.id)) return false;
      if (practiceFilters.status === "bookmarks" && !state.bookmarks.includes(q.id)) return false;
      if (kw) {
        const blob = [q.stem, q.explanation, q.answer, ...(q.options || []), q.sourceLabel].join(" ").toLowerCase();
        if (!blob.includes(kw)) return false;
      }
      return true;
    });

    if (preserveId) {
      const idx = practiceList.findIndex((q) => q.id === preserveId);
      practiceIdx = idx >= 0 ? idx : 0;
    } else if (practiceIdx >= practiceList.length) {
      practiceIdx = 0;
    }

    // Sync select UI
    const map = [
      ["filterChapter", practiceFilters.chapter],
      ["filterType", practiceFilters.type],
      ["filterSource", practiceFilters.source],
      ["filterStatus", practiceFilters.status],
    ];
    for (const [id, val] of map) {
      const el = document.getElementById(id);
      if (el && el.value !== val) el.value = val;
    }
    const fmBtn = document.getElementById("btnToggleFillMode");
    if (fmBtn) fmBtn.textContent = state.fillMode === "input" ? "✍️ 填空：输入判分" : "🙈 填空：挖空背诵";
  }

  function renderPracticeStage() {
    const stage = document.getElementById("practiceStage");
    const navBar = document.getElementById("practiceNavBar");
    const counter = document.getElementById("practiceCounter");
    if (!stage) return;

    renderAnswerSheet();

    if (!practiceList.length) {
      setText("practiceCounter", "0 / 0");
      if (navBar) navBar.style.display = "none";
      stage.innerHTML = `
        <div class="empty-state">
          <h3>当前筛选条件下没有匹配的题目</h3>
          <p>请放宽上方筛选条件或清空搜索关键词。</p>
          <button class="btn-primary-sm" style="margin-top:14px;" id="btnResetFilters">重置全部筛选</button>
        </div>
      `;
      return;
    }

    if (navBar) navBar.style.display = "flex";
    const q = practiceList[practiceIdx];
    if (counter) counter.textContent = `第 ${practiceIdx + 1} / ${practiceList.length} 题`;

    const prevBtn = document.getElementById("btnPrevQ");
    const nextBtn = document.getElementById("btnNextQ");
    if (prevBtn) prevBtn.disabled = practiceIdx === 0;
    if (nextBtn) nextBtn.disabled = practiceIdx >= practiceList.length - 1;

    stage.innerHTML = buildQuestionCardHtml(q);
    typesetMath(stage);
  }

  function buildQuestionCardHtml(q) {
    const ch = CHAPTER_MAP[q.chapterId];
    const tMeta = TYPE_META[q.type] || { label: q.type };
    const isBm = state.bookmarks.includes(q.id);
    const isMastered = state.mastered.includes(q.id);
    const diffStars = "★".repeat(q.difficulty || 2) + "☆".repeat(3 - (q.difficulty || 2));

    let bodyHtml = "";
    let explainHtml = "";

    if (q.type === "mcq") {
      const submitted = sessionObjAns[q.id];
      bodyHtml = `
        <div class="q-stem">${renderInlineText(q.stem)}</div>
        <div class="options-list">
          ${(q.options || []).map((opt, idx) => {
            const letter = ["A", "B", "C", "D"][idx];
            const cleanOpt = opt.replace(/^[A-D][\.、\s]+/, "");
            let cls = "";
            if (submitted) {
              if (letter === q.answer) cls = "correct";
              else if (letter === submitted && submitted !== q.answer) cls = "wrong";
            }
            return `
              <button class="option-btn ${cls}" data-mcq-pick="${letter}" ${submitted ? "disabled" : ""}>
                <span class="opt-key">${letter}</span>
                <span>${renderInlineText(cleanOpt)}</span>
              </button>
            `;
          }).join("")}
        </div>
      `;
      if (submitted) {
        const ok = submitted === q.answer;
        explainHtml = renderExplanationPanel(q, ok ? "ok" : "bad", ok ? `✅ 回答正确！标准答案：${q.answer}` : `❌ 你的选择：${submitted} ｜ 标准答案：${q.answer}`);
      }
    } else if (q.type === "tf") {
      const submitted = sessionObjAns[q.id];
      const hasSub = submitted !== undefined;
      const tCls = hasSub ? (q.answer === true ? "correct" : submitted === true ? "wrong" : "") : "";
      const fCls = hasSub ? (q.answer === false ? "correct" : submitted === false ? "wrong" : "") : "";
      bodyHtml = `
        <div class="q-stem">${renderInlineText(q.stem)}</div>
        <div class="tf-row">
          <button class="option-btn ${tCls}" data-tf-pick="true" ${hasSub ? "disabled" : ""}>
            <span class="opt-key">T</span><span>✓ 正确</span>
          </button>
          <button class="option-btn ${fCls}" data-tf-pick="false" ${hasSub ? "disabled" : ""}>
            <span class="opt-key">F</span><span>✕ 错误</span>
          </button>
        </div>
      `;
      if (hasSub) {
        const ok = submitted === q.answer;
        const ansText = q.answer ? "正确（✓）" : "错误（✕）";
        explainHtml = renderExplanationPanel(q, ok ? "ok" : "bad", ok ? `✅ 判断正确！标准答案：${ansText}` : `❌ 判断有误！标准答案：${ansText}`);
      }
    } else if (q.type === "fill") {
      const blanks = q.blanks || [];
      const parts = String(q.stem || "").split("____");
      const draft = sessionFillDraft[q.id] || blanks.map(() => "");
      const graded = sessionFillGraded[q.id];
      const cloakSet = sessionFillCloak[q.id] || new Set();

      let stemHtml = "";
      parts.forEach((part, idx) => {
        stemHtml += renderInlineText(part);
        if (idx < blanks.length) {
          if (state.fillMode === "cloak") {
            const isOpen = cloakSet.has(idx);
            stemHtml += `<button class="cloak-chip ${isOpen ? "open" : ""}" data-cloak-idx="${idx}">${isOpen ? renderInlineText(blanks[idx].answer) : `点击揭示第 ${idx + 1} 空`}</button>`;
          } else {
            const val = draft[idx] || "";
            const gCls = graded ? (graded[idx] ? "ok" : "bad") : "";
            const ph = sessionFillHinted[q.id] ? `提示：${String(blanks[idx].answer).slice(0, 2)}…` : `第 ${idx + 1} 空`;
            stemHtml += `<input type="text" class="fill-input ${gCls}" data-fill-idx="${idx}" value="${escHtml(val)}" placeholder="${escHtml(ph)}" />`;
          }
        }
      });

      bodyHtml = `
        <div class="fill-stem-box">${stemHtml}</div>
        <div class="fill-actions">
          ${state.fillMode === "input" ? `
            <button class="btn-primary-sm" data-fill-action="grade">✓ 提交批改</button>
            <button class="btn-soft-sm" data-fill-action="hint">💡 提示首字</button>
            <button class="btn-soft-sm" data-fill-action="reveal">👁️ 显示答案与解析</button>
          ` : `
            <button class="btn-primary-sm" data-fill-action="cloak-all">👁️ 全部揭示并看解析</button>
            <button class="btn-soft-sm" data-fill-action="cloak-hide">🙈 全部重新遮盖</button>
          `}
        </div>
      `;

      if (graded || sessionCalcRevealed.has(q.id)) {
        const allOk = graded && graded.every(Boolean);
        const rightCount = graded ? graded.filter(Boolean).length : 0;
        const ansLine = blanks.map((b, i) => `空${i + 1}：${b.answer}`).join("　｜　");
        const verdict = graded
          ? (allOk ? `✅ 全对（${rightCount}/${blanks.length}）` : `📝 命中 ${rightCount}/${blanks.length} 空`)
          : `📖 标准填空答案`;
        explainHtml = renderExplanationPanel(q, allOk ? "ok" : graded ? "bad" : "info", verdict, ansLine);
      }
    } else if (q.type === "calc") {
      const revealed = sessionCalcRevealed.has(q.id);
      const scratch = sessionScratch[q.id] || "";
      bodyHtml = `
        <div class="q-stem">${renderRichText(q.stem, false)}</div>
        <textarea class="scratch-area" data-scratch-q="${q.id}" placeholder="✏️ 草稿演算区：先写下你的公式、步骤与最终结果（带单位和有效数字），再核对严谨标准解析...">${escHtml(scratch)}</textarea>
        <div class="calc-actions">
          <button class="btn-primary-sm" data-calc-reveal="${q.id}">${revealed ? "收起标准解析" : "🔬 查看标准解答与严谨解析"}</button>
        </div>
      `;
      if (revealed) {
        explainHtml = renderExplanationPanel(q, "info", "🔬 严谨分步解析与采分自检", q.answer, q.steps);
      }
    }

    return `
      <div class="q-card" data-qid="${q.id}">
        <div class="q-meta-bar">
          <div class="q-tags">
            <span class="q-tag type">${escHtml(tMeta.label)}</span>
            ${ch ? `<span class="q-tag">${escHtml(ch.num)} ${escHtml(ch.title)}</span>` : ""}
            ${q.sourceLabel ? `<span class="q-tag source">${escHtml(q.sourceLabel)}</span>` : ""}
            ${q.isMustExam ? `<span class="q-tag must">🔥 考纲必考</span>` : ""}
            <span class="q-tag diff" title="难度">${diffStars}</span>
          </div>
          <div class="q-tools">
            ${ch ? `<button class="q-tool-btn" data-action="open-kp" data-ch="${ch.id}" title="跳转到本章知识点复习">📚 复习本章考点</button>` : ""}
            <button class="q-tool-btn ${isBm ? "active-bm" : ""}" data-toggle-bm="${q.id}">${isBm ? "⭐ 已收藏" : "☆ 收藏"}</button>
            <button class="q-tool-btn ${isMastered ? "active-ok" : ""}" data-toggle-master="${q.id}">${isMastered ? "✓ 已掌握" : "○ 标记掌握"}</button>
          </div>
        </div>
        ${bodyHtml}
        ${explainHtml}
      </div>
    `;
  }

  function renderExplanationPanel(q, verdictType, verdictText, stdAnswer, steps) {
    const checkedSteps = sessionCalcSteps[q.id] || new Set();
    const stepsHtml = steps && steps.length
      ? `
        <div class="steps-checklist">
          <div class="steps-checklist-head">
            <span>📋 关键采分步骤自检清单（勾选你写对的步骤）</span>
            <span>命中 ${checkedSteps.size} / ${steps.length}</span>
          </div>
          ${steps.map((st, idx) => `
            <label class="step-check-item">
              <input type="checkbox" data-step-q="${q.id}" data-step-idx="${idx}" ${checkedSteps.has(idx) ? "checked" : ""} />
              <span>${renderInlineText(st)}</span>
            </label>
          `).join("")}
        </div>
      ` : "";

    return `
      <div class="explain-panel">
        <div class="explain-verdict">
          <span class="verdict-badge ${verdictType}">${escHtml(verdictText)}</span>
          ${q.type !== "mcq" && q.type !== "tf" && !state.mastered.includes(q.id)
            ? `<button class="btn-emerald-sm" data-toggle-master="${q.id}">✓ 懂了，标记已掌握</button>`
            : ""}
        </div>
        ${stdAnswer ? `<div class="std-answer-box">✅ 标准答案：${renderInlineText(stdAnswer)}</div>` : ""}
        ${stepsHtml}
        <div class="explain-title">🔬 严谨细微解析</div>
        <div class="rich-text">${renderRichText(q.explanation, true)}</div>
      </div>
    `;
  }

  function renderAnswerSheet() {
    const grid = document.getElementById("answerSheetGrid");
    if (!grid) return;
    grid.innerHTML = practiceList.map((q, i) => {
      const cls = i === practiceIdx
        ? "current"
        : state.mistakes.includes(q.id)
          ? "mistake"
          : state.mastered.includes(q.id)
            ? "mastered"
            : "";
      return `<button class="sheet-num ${cls}" data-jump-idx="${i}">${i + 1}</button>`;
    }).join("");
  }

  function recordObjectiveOutcome(q, isCorrect) {
    state.objStats.answered[q.id] = isCorrect;
    if (isCorrect) {
      if (!state.mastered.includes(q.id)) state.mastered.push(q.id);
      state.mistakes = state.mistakes.filter((id) => id !== q.id);
    } else {
      if (!state.mistakes.includes(q.id)) state.mistakes.push(q.id);
      state.mastered = state.mastered.filter((id) => id !== q.id);
    }
    saveState();
  }

  /* ===== View 4: Mock Exam Room ===== */
  function renderExamView() {
    const setup = document.getElementById("examSetup");
    const active = document.getElementById("examActive");
    if (!setup || !active) return;

    if (activeExam) {
      setup.style.display = "none";
      active.style.display = "block";
      renderActiveExam();
      return;
    }

    setup.style.display = "block";
    active.style.display = "none";

    const grid = document.getElementById("examModeGrid");
    if (!grid) return;

    const cards = [
      {
        key: "random",
        featured: true,
        badge: "智能组卷",
        title: "🎲 全书期末仿真随机卷",
        desc: "按 NWAFU 期末试卷结构从 10 章题库随机抽取：15 道单选 + 10 道判断 + 8 道填空 + 4 道计算大题，每次生成全新试卷。",
        btn: "立即随机组卷开考",
      },
      ...EXAM_META.map((em) => {
        const cnt = ALL_QS.filter((q) => q.source === em.key).length;
        return {
          key: em.key,
          featured: false,
          badge: "真题原卷",
          title: `🏆 ${em.title}`,
          desc: `${em.sub}，完整收录全部 ${cnt} 道原卷试题（单选/填空/判断/计算），限时 120 分钟全真演练。`,
          btn: `开始 ${em.title}`,
        };
      }),
    ];

    grid.innerHTML = cards.map((c) => `
      <div class="exam-mode-card ${c.featured ? "featured" : ""}">
        <span class="split-badge ${c.featured ? "emerald" : "blue"}">${c.badge}</span>
        <h3>${c.title}</h3>
        <p>${c.desc}</p>
        <button class="btn-primary-sm" data-start-exam="${c.key}">${c.btn}</button>
      </div>
    `).join("");
  }

  function startMockExam(mode) {
    let qs = [];
    let title = "";
    if (mode === "random") {
      title = "全书期末仿真随机卷";
      const pick = (type, n) => shuffleArray(ALL_QS.filter((q) => q.type === type)).slice(0, n);
      qs = [...pick("mcq", 15), ...pick("tf", 10), ...pick("fill", 8), ...pick("calc", 4)];
    } else {
      const em = EXAM_META.find((e) => e.key === mode);
      title = em ? em.title : "期末模拟卷";
      const order = { mcq: 1, fill: 2, tf: 3, calc: 4 };
      qs = ALL_QS.filter((q) => q.source === mode).sort((a, b) => (order[a.type] || 9) - (order[b.type] || 9));
    }

    if (!qs.length) {
      showToast("当前试卷暂无可用试题");
      return;
    }

    activeExam = {
      title,
      qs,
      answers: {},
      submitted: false,
      secondsLeft: 120 * 60,
    };

    clearInterval(examTimer);
    examTimer = setInterval(() => {
      if (!activeExam || activeExam.submitted) return;
      activeExam.secondsLeft = Math.max(0, activeExam.secondsLeft - 1);
      const tEl = document.getElementById("examTimerVal");
      if (tEl) tEl.textContent = formatTime(activeExam.secondsLeft);
      if (activeExam.secondsLeft === 0) submitMockExam();
    }, 1000);

    renderExamView();
  }

  function formatTime(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function submitMockExam() {
    if (!activeExam || activeExam.submitted) return;
    activeExam.submitted = true;
    clearInterval(examTimer);

    // Record objective results into global mistakes/mastered
    for (const q of activeExam.qs) {
      if (q.type === "mcq" || q.type === "tf") {
        const ua = activeExam.answers[q.id];
        if (ua !== undefined) recordObjectiveOutcome(q, ua === q.answer);
        else {
          if (!state.mistakes.includes(q.id)) state.mistakes.push(q.id);
        }
      } else if (q.type === "fill") {
        const arr = activeExam.answers[q.id] || [];
        const allOk = (q.blanks || []).every((b, idx) => isFillCorrect(arr[idx], b));
        recordObjectiveOutcome(q, allOk);
      }
    }
    saveState();
    renderActiveExam();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderActiveExam() {
    const box = document.getElementById("examActive");
    if (!box || !activeExam) return;

    let reportHtml = "";
    if (activeExam.submitted) {
      let objTotal = 0;
      let objOk = 0;
      for (const q of activeExam.qs) {
        if (q.type === "mcq" || q.type === "tf") {
          objTotal++;
          if (activeExam.answers[q.id] === q.answer) objOk++;
        } else if (q.type === "fill") {
          objTotal++;
          const arr = activeExam.answers[q.id] || [];
          if ((q.blanks || []).every((b, i) => isFillCorrect(arr[i], b))) objOk++;
        }
      }
      const calcTotal = activeExam.qs.filter((q) => q.type === "calc").length;
      const pct = objTotal ? Math.round((objOk / objTotal) * 100) : 0;
      reportHtml = `
        <div class="exam-report-card">
          <h3 style="font-size:20px;margin-bottom:6px;">🎉 已交卷：${escHtml(activeExam.title)}</h3>
          <p>客观题（单选 + 判断 + 填空）全对 <strong>${objOk} / ${objTotal}</strong> 题（正确率 <strong>${pct}%</strong>）；另有 <strong>${calcTotal}</strong> 道计算大题请对照下方严谨解析与采分步自评。所有错题已自动收录进错题本！</p>
        </div>
      `;
    }

    const qHtml = activeExam.qs.map((q, idx) => {
      const tMeta = TYPE_META[q.type] || { label: q.type };
      const ua = activeExam.answers[q.id];
      let inner = "";

      if (q.type === "mcq") {
        inner = `
          <div class="q-stem">${idx + 1}. ${renderInlineText(q.stem)}</div>
          <div class="options-list">
            ${(q.options || []).map((opt, oi) => {
              const letter = ["A", "B", "C", "D"][oi];
              const cleanOpt = opt.replace(/^[A-D][\.、\s]+/, "");
              let cls = "";
              if (activeExam.submitted) {
                if (letter === q.answer) cls = "correct";
                else if (ua === letter) cls = "wrong";
              } else if (ua === letter) {
                cls = "selected";
              }
              return `<button class="option-btn ${cls}" data-exam-mcq="${q.id}" data-val="${letter}" ${activeExam.submitted ? "disabled" : ""}><span class="opt-key">${letter}</span><span>${renderInlineText(cleanOpt)}</span></button>`;
            }).join("")}
          </div>
        `;
      } else if (q.type === "tf") {
        const tCls = activeExam.submitted ? (q.answer === true ? "correct" : ua === true ? "wrong" : "") : (ua === true ? "selected" : "");
        const fCls = activeExam.submitted ? (q.answer === false ? "correct" : ua === false ? "wrong" : "") : (ua === false ? "selected" : "");
        inner = `
          <div class="q-stem">${idx + 1}. ${renderInlineText(q.stem)}</div>
          <div class="tf-row">
            <button class="option-btn ${tCls}" data-exam-tf="${q.id}" data-val="true" ${activeExam.submitted ? "disabled" : ""}><span class="opt-key">T</span><span>✓ 正确</span></button>
            <button class="option-btn ${fCls}" data-exam-tf="${q.id}" data-val="false" ${activeExam.submitted ? "disabled" : ""}><span class="opt-key">F</span><span>✕ 错误</span></button>
          </div>
        `;
      } else if (q.type === "fill") {
        const blanks = q.blanks || [];
        const parts = String(q.stem || "").split("____");
        const arr = ua || blanks.map(() => "");
        let stem = `${idx + 1}. `;
        parts.forEach((p, pi) => {
          stem += renderInlineText(p);
          if (pi < blanks.length) {
            const cls = activeExam.submitted ? (isFillCorrect(arr[pi], blanks[pi]) ? "ok" : "bad") : "";
            stem += `<input type="text" class="fill-input ${cls}" data-exam-fill="${q.id}" data-idx="${pi}" value="${escHtml(arr[pi] || "")}" ${activeExam.submitted ? "disabled" : ""} placeholder="空${pi + 1}" />`;
          }
        });
        inner = `<div class="fill-stem-box">${stem}</div>`;
      } else {
        inner = `
          <div class="q-stem">${idx + 1}. ${renderRichText(q.stem, false)}</div>
          <textarea class="scratch-area" data-exam-calc="${q.id}" ${activeExam.submitted ? "disabled" : ""} placeholder="在此书写演算过程与最终答案...">${escHtml(ua || "")}</textarea>
        `;
      }

      const exp = activeExam.submitted
        ? renderExplanationPanel(
            q,
            "info",
            q.type === "fill"
              ? `标准填空：${(q.blanks || []).map((b, i) => `空${i + 1}：${b.answer}`).join(" ｜ ")}`
              : q.type === "mcq"
                ? `标准答案：${q.answer}`
                : q.type === "tf"
                  ? `标准答案：${q.answer ? "正确（✓）" : "错误（✕）"}`
                  : "标准解答与采分步",
            q.type === "calc" ? q.answer : "",
            q.steps
          )
        : "";

      return `
        <div class="q-card">
          <div class="q-meta-bar">
            <div class="q-tags">
              <span class="q-tag type">第 ${idx + 1} 题 · ${escHtml(tMeta.label)}</span>
              ${CHAPTER_MAP[q.chapterId] ? `<span class="q-tag">${escHtml(CHAPTER_MAP[q.chapterId].num)}</span>` : ""}
            </div>
          </div>
          ${inner}
          ${exp}
        </div>
      `;
    }).join("");

    box.innerHTML = `
      <div class="exam-topbar">
        <div>
          <strong>${escHtml(activeExam.title)}</strong>
          <span style="color:var(--text-muted);font-size:13px;margin-left:10px;">共 ${activeExam.qs.length} 题</span>
        </div>
        <div class="exam-timer">⏱️ <span id="examTimerVal">${formatTime(activeExam.secondsLeft)}</span></div>
        <div style="display:flex;gap:8px;">
          ${!activeExam.submitted ? `<button class="btn-emerald-sm" id="btnSubmitExam">✓ 立即交卷批改</button>` : ""}
          <button class="btn-soft-sm" id="btnExitExam">退出考场</button>
        </div>
      </div>
      ${reportHtml}
      ${qHtml}
    `;

    typesetMath(box);
  }

  /* ===== View 5: Flashcards ===== */
  function applyFlashcardFilters() {
    const chVal = document.getElementById("fcChapterFilter")?.value || "all";
    const tagVal = document.getElementById("fcTagFilter")?.value || "all";
    fcList = ALL_FCS.filter((f) => {
      if (chVal !== "all" && f.chapterId !== chVal) return false;
      if (tagVal !== "all" && f.tag !== tagVal) return false;
      return true;
    });
    if (fcIdx >= fcList.length) fcIdx = 0;
    fcFlipped = false;
  }

  function renderFlashcardStage() {
    const stage = document.getElementById("flashcardStage");
    if (!stage) return;
    setText("fcCounter", fcList.length ? `${fcIdx + 1} / ${fcList.length}` : "0 / 0");

    if (!fcList.length) {
      stage.innerHTML = `<div class="empty-state"><h3>当前筛选下暂无闪卡</h3></div>`;
      return;
    }

    const fc = fcList[fcIdx];
    const ch = CHAPTER_MAP[fc.chapterId];
    const done = state.fcDone.includes(fc.id);

    stage.innerHTML = `
      <div class="fc-card-wrap">
        <div class="fc-card ${fcFlipped ? "flipped" : ""}" id="fcCardBox">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="fc-face-label">${fcFlipped ? "✅ 背面 · 核心定义 / 严谨答案" : "❓ 正面 · 考前自测提问"}</span>
            <div style="display:flex;gap:6px;">
              ${ch ? `<span class="q-tag">${escHtml(ch.num)} ${escHtml(ch.title)}</span>` : ""}
              <span class="q-tag source">${escHtml(fc.tag || "核心概念")}</span>
            </div>
          </div>
          <div class="fc-body rich-text">
            ${fcFlipped ? renderRichText(fc.back, false) : renderRichText(fc.front, false)}
          </div>
          <div class="fc-hint">点击卡片任意处或按 <kbd>Space</kbd> 翻转查看${fcFlipped ? "问题" : "答案"}</div>
        </div>
        <div class="fc-controls">
          <button class="btn-nav" id="btnFcPrev" ${fcIdx === 0 ? "disabled" : ""}>← 上一张</button>
          <button class="btn-soft-sm" id="btnFcFlip">🔄 翻转卡片</button>
          <button class="${done ? "btn-emerald-sm" : "btn-soft-sm"}" id="btnFcDone">${done ? "✓ 已记牢" : "○ 标记已记牢"}</button>
          <button class="btn-nav primary" id="btnFcNext" ${fcIdx >= fcList.length - 1 ? "disabled" : ""}>下一张 →</button>
        </div>
      </div>
    `;
    typesetMath(stage);
  }

  /* ===== View 6: Mistakes & Bookmarks ===== */
  function renderMistakesView() {
    setText("mTabErrCount", state.mistakes.length);
    setText("mTabBmCount", state.bookmarks.length);
    document.querySelectorAll(".subtab").forEach((t) => {
      t.classList.toggle("active", t.dataset.msub === activeMistakeSub);
    });

    const ids = activeMistakeSub === "mistakes" ? state.mistakes : state.bookmarks;
    const items = ids.map((id) => ALL_QS.find((q) => q.id === id)).filter(Boolean);
    const list = document.getElementById("mistakesList");
    if (!list) return;

    if (!items.length) {
      list.innerHTML = `
        <div class="empty-state">
          <h3>${activeMistakeSub === "mistakes" ? "🎉 太棒了！错题本目前是空的" : "还没有收藏任何题目"}</h3>
          <p>${activeMistakeSub === "mistakes" ? "刷题或模拟考中答错的题目会自动汇总到这里，方便考前集中消灭。" : "在刷题时点击「☆ 收藏」即可把高价值易错题存到这里。"}</p>
        </div>
      `;
      return;
    }

    list.innerHTML = items.map((q) => {
      const ch = CHAPTER_MAP[q.chapterId];
      const tm = TYPE_META[q.type] || { label: q.type };
      return `
        <div class="mistake-item">
          <div class="mistake-item-body">
            <div class="q-tags">
              <span class="q-tag type">${escHtml(tm.label)}</span>
              ${ch ? `<span class="q-tag">${escHtml(ch.num)} ${escHtml(ch.title)}</span>` : ""}
              ${q.sourceLabel ? `<span class="q-tag source">${escHtml(q.sourceLabel)}</span>` : ""}
            </div>
            <div class="mistake-item-stem">${renderInlineText(q.stem)}</div>
          </div>
          <div class="mistake-item-actions">
            <button class="btn-primary-sm" data-goto-q="${q.id}">✏️ 重做此题</button>
            <button class="btn-soft-sm" data-remove-pool="${q.id}">移出列表</button>
          </div>
        </div>
      `;
    }).join("");

    typesetMath(list);
  }

  function shuffleArray(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /* ===== Event Delegation ===== */
  function bindEvents() {
    // Sidebar nav
    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });
    document.getElementById("topbarBackBtn")?.addEventListener("click", () => switchView("dashboard"));
    document.getElementById("menuToggle")?.addEventListener("click", () => {
      document.getElementById("sidebar")?.classList.toggle("open");
      document.getElementById("sidebarBackdrop")?.classList.toggle("open");
    });
    document.getElementById("sidebarBackdrop")?.addEventListener("click", closeMobileSidebar);

    // Theme
    document.getElementById("themeToggle")?.addEventListener("click", () => {
      state.theme = state.theme === "dark" ? "light" : "dark";
      applyTheme();
      saveState();
    });

    // Global search
    document.getElementById("globalSearch")?.addEventListener("input", (e) => {
      searchKeyword = e.target.value || "";
      if (currentView === "knowledge") renderKnowledgeView();
      else {
        if (currentView !== "practice" && searchKeyword.trim().length >= 2) {
          switchView("practice");
        } else if (currentView === "practice") {
          applyPracticeFilters();
          renderPracticeStage();
        }
      }
    });

    // Hero & Split Guide buttons
    document.getElementById("btnHeroKnowledge")?.addEventListener("click", () => switchView("knowledge"));
    document.getElementById("btnHeroPractice")?.addEventListener("click", () => {
      practiceFilters = { chapter: "all", type: "all", source: "all", status: "all" };
      practiceIdx = 0;
      switchView("practice");
    });
    document.getElementById("btnHeroExam")?.addEventListener("click", () => switchView("exam"));
    document.getElementById("btnHeroFlash")?.addEventListener("click", () => switchView("flashcard"));
    document.getElementById("btnSplitKnowledge")?.addEventListener("click", () => switchView("knowledge"));
    document.getElementById("btnSplitMustOnly")?.addEventListener("click", () => {
      kpImportanceFilter = "must";
      syncKpFilterPills();
      switchView("knowledge");
    });
    document.getElementById("btnSplitPractice")?.addEventListener("click", () => {
      practiceFilters = { chapter: "all", type: "all", source: "all", status: "all" };
      switchView("practice");
    });
    document.getElementById("btnSplitCalc")?.addEventListener("click", () => {
      practiceFilters = { chapter: "all", type: "calc", source: "all", status: "all" };
      practiceIdx = 0;
      switchView("practice");
    });

    // Export / Import / Reset Progress
    document.getElementById("exportProgressBtn")?.addEventListener("click", () => {
      const payload = { exportedAt: new Date().toISOString(), app: "nwafu-inorganic-chem", state };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `无机化学复习进度_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      showToast("✅ 已导出学习进度 JSON 文件");
    });

    document.getElementById("importProgressBtn")?.addEventListener("click", () => {
      document.getElementById("importFileInput")?.click();
    });
    document.getElementById("importFileInput")?.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          const s = parsed.state || parsed;
          if (!s || (!Array.isArray(s.mastered) && !Array.isArray(s.kpDone))) throw new Error("格式无效");
          state = {
            kpDone: Array.isArray(s.kpDone) ? s.kpDone : [],
            fcDone: Array.isArray(s.fcDone) ? s.fcDone : [],
            mastered: Array.isArray(s.mastered) ? s.mastered : [],
            mistakes: Array.isArray(s.mistakes) ? s.mistakes : [],
            bookmarks: Array.isArray(s.bookmarks) ? s.bookmarks : [],
            objStats: s.objStats && s.objStats.answered ? s.objStats : { answered: {} },
            theme: s.theme === "dark" ? "dark" : state.theme,
            fillMode: s.fillMode === "cloak" ? "cloak" : "input",
          };
          applyTheme();
          saveState();
          switchView(currentView);
          showToast("✅ 学习进度已成功恢复！");
        } catch (_) {
          showToast("❌ 导入失败：请选择本网站导出的 JSON 备份文件");
        }
      };
      reader.readAsText(file);
      e.target.value = "";
    });

    document.getElementById("resetProgressBtn")?.addEventListener("click", () => {
      if (!confirm("确定清空所有知识点打卡、刷题掌握度、错题本与收藏记录吗？")) return;
      const keepTheme = state.theme;
      state = defaultState();
      state.theme = keepTheme;
      sessionObjAns = {};
      sessionFillDraft = {};
      sessionFillGraded = {};
      sessionCalcRevealed.clear();
      saveState();
      switchView(currentView);
      showToast("已重置全部本地学习记录");
    });

    // Knowledge importance pills
    document.querySelectorAll("[data-kp-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        kpImportanceFilter = btn.dataset.kpFilter;
        syncKpFilterPills();
        renderKnowledgeView();
      });
    });

    // Practice toolbar selects
    ["filterChapter", "filterType", "filterSource", "filterStatus"].forEach((id) => {
      document.getElementById(id)?.addEventListener("change", () => {
        practiceFilters.chapter = document.getElementById("filterChapter").value;
        practiceFilters.type = document.getElementById("filterType").value;
        practiceFilters.source = document.getElementById("filterSource").value;
        practiceFilters.status = document.getElementById("filterStatus").value;
        practiceIdx = 0;
        applyPracticeFilters();
        renderPracticeStage();
      });
    });

    document.getElementById("btnToggleFillMode")?.addEventListener("click", () => {
      state.fillMode = state.fillMode === "input" ? "cloak" : "input";
      saveState();
      applyPracticeFilters(practiceList[practiceIdx]?.id);
      renderPracticeStage();
      showToast(state.fillMode === "input" ? "已切换：填空输入判分模式" : "已切换：填空挖空背诵模式");
    });

    document.getElementById("btnShufflePractice")?.addEventListener("click", () => {
      practiceList = shuffleArray(practiceList);
      practiceIdx = 0;
      renderPracticeStage();
      showToast("🔀 已随机打乱当前题列");
    });

    document.getElementById("btnToggleSheet")?.addEventListener("click", () => {
      const d = document.getElementById("answerSheetDrawer");
      if (d) d.style.display = d.style.display === "none" ? "block" : "none";
    });
    document.getElementById("btnCloseSheet")?.addEventListener("click", () => {
      const d = document.getElementById("answerSheetDrawer");
      if (d) d.style.display = "none";
    });

    document.getElementById("btnPrevQ")?.addEventListener("click", () => {
      if (practiceIdx > 0) { practiceIdx--; renderPracticeStage(); window.scrollTo({ top: 0, behavior: "smooth" }); }
    });
    document.getElementById("btnNextQ")?.addEventListener("click", () => {
      if (practiceIdx < practiceList.length - 1) { practiceIdx++; renderPracticeStage(); window.scrollTo({ top: 0, behavior: "smooth" }); }
    });

    // Flashcard filters
    document.getElementById("fcChapterFilter")?.addEventListener("change", () => { applyFlashcardFilters(); renderFlashcardStage(); });
    document.getElementById("fcTagFilter")?.addEventListener("change", () => { applyFlashcardFilters(); renderFlashcardStage(); });
    document.getElementById("btnFcShuffle")?.addEventListener("click", () => {
      fcList = shuffleArray(fcList);
      fcIdx = 0;
      fcFlipped = false;
      renderFlashcardStage();
      showToast("🔀 闪卡已随机打乱");
    });

    // Mistakes subtabs
    document.querySelectorAll(".subtab").forEach((t) => {
      t.addEventListener("click", () => {
        activeMistakeSub = t.dataset.msub;
        renderMistakesView();
      });
    });
    document.getElementById("btnPracticePool")?.addEventListener("click", () => {
      practiceFilters = { chapter: "all", type: "all", source: "all", status: activeMistakeSub };
      practiceIdx = 0;
      switchView("practice");
    });

    // Global delegated clicks inside mainContent
    document.getElementById("mainContent")?.addEventListener("click", handleDelegatedClick);
    document.getElementById("mainContent")?.addEventListener("input", handleDelegatedInput);
    document.getElementById("mainContent")?.addEventListener("change", handleDelegatedChange);

    // Keyboard shortcuts
    document.addEventListener("keydown", handleKeyboard);
  }

  function syncKpFilterPills() {
    document.querySelectorAll("[data-kp-filter]").forEach((b) => {
      b.classList.toggle("active", b.dataset.kpFilter === kpImportanceFilter);
    });
  }

  function handleDelegatedClick(e) {
    const btn = e.target.closest("button, .type-card, #fcCardBox");
    if (!btn) return;

    // Dashboard & cross-view jumps
    if (btn.dataset.action === "open-kp") {
      activeKpChapterId = btn.dataset.ch;
      searchKeyword = "";
      const gs = document.getElementById("globalSearch");
      if (gs) gs.value = "";
      switchView("knowledge");
      return;
    }
    if (btn.dataset.action === "open-q") {
      practiceFilters = { chapter: btn.dataset.ch, type: "all", source: "all", status: "all" };
      practiceIdx = 0;
      switchView("practice");
      return;
    }
    if (btn.dataset.action === "practice-type") {
      practiceFilters = { chapter: "all", type: btn.dataset.type, source: "all", status: "all" };
      practiceIdx = 0;
      switchView("practice");
      return;
    }
    if (btn.dataset.action === "practice-exam") {
      practiceFilters = { chapter: "all", type: "all", source: btn.dataset.exam, status: "all" };
      practiceIdx = 0;
      switchView("practice");
      return;
    }
    if (btn.dataset.action === "mock-exam") {
      switchView("exam");
      startMockExam(btn.dataset.exam);
      return;
    }

    // Knowledge TOC & section mastery
    if (btn.dataset.kpCh) {
      activeKpChapterId = btn.dataset.kpCh;
      renderKnowledgeView();
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    if (btn.id === "btnClearKpSearch") {
      searchKeyword = "";
      const gs = document.getElementById("globalSearch");
      if (gs) gs.value = "";
      renderKnowledgeView();
      return;
    }
    if (btn.dataset.toggleKp) {
      const id = btn.dataset.toggleKp;
      if (state.kpDone.includes(id)) state.kpDone = state.kpDone.filter((x) => x !== id);
      else state.kpDone.push(id);
      saveState();
      renderKnowledgeView();
      return;
    }

    // Practice sheet jump / reset
    if (btn.dataset.jumpIdx !== undefined) {
      practiceIdx = Number(btn.dataset.jumpIdx);
      renderPracticeStage();
      return;
    }
    if (btn.id === "btnResetFilters") {
      practiceFilters = { chapter: "all", type: "all", source: "all", status: "all" };
      searchKeyword = "";
      const gs = document.getElementById("globalSearch");
      if (gs) gs.value = "";
      applyPracticeFilters();
      renderPracticeStage();
      return;
    }

    // Bookmark & Master toggle
    if (btn.dataset.toggleBm) {
      const id = btn.dataset.toggleBm;
      if (state.bookmarks.includes(id)) {
        state.bookmarks = state.bookmarks.filter((x) => x !== id);
        showToast("已取消收藏");
      } else {
        state.bookmarks.push(id);
        showToast("⭐ 已加入重点收藏");
      }
      saveState();
      renderPracticeStage();
      return;
    }
    if (btn.dataset.toggleMaster) {
      const id = btn.dataset.toggleMaster;
      if (state.mastered.includes(id)) {
        state.mastered = state.mastered.filter((x) => x !== id);
      } else {
        state.mastered.push(id);
        state.mistakes = state.mistakes.filter((x) => x !== id);
        showToast("✓ 已标记为掌握");
      }
      saveState();
      renderPracticeStage();
      return;
    }

    // MCQ pick
    if (btn.dataset.mcqPick) {
      const q = practiceList[practiceIdx];
      if (!q || sessionObjAns[q.id]) return;
      sessionObjAns[q.id] = btn.dataset.mcqPick;
      recordObjectiveOutcome(q, btn.dataset.mcqPick === q.answer);
      renderPracticeStage();
      return;
    }

    // TF pick
    if (btn.dataset.tfPick) {
      const q = practiceList[practiceIdx];
      if (!q || sessionObjAns[q.id] !== undefined) return;
      const pick = btn.dataset.tfPick === "true";
      sessionObjAns[q.id] = pick;
      recordObjectiveOutcome(q, pick === q.answer);
      renderPracticeStage();
      return;
    }

    // Fill actions
    if (btn.dataset.cloakIdx !== undefined) {
      const q = practiceList[practiceIdx];
      if (!q) return;
      if (!sessionFillCloak[q.id]) sessionFillCloak[q.id] = new Set();
      const idx = Number(btn.dataset.cloakIdx);
      if (sessionFillCloak[q.id].has(idx)) sessionFillCloak[q.id].delete(idx);
      else sessionFillCloak[q.id].add(idx);
      renderPracticeStage();
      return;
    }
    if (btn.dataset.fillAction) {
      const q = practiceList[practiceIdx];
      if (!q) return;
      const act = btn.dataset.fillAction;
      if (act === "grade") {
        const draft = sessionFillDraft[q.id] || (q.blanks || []).map(() => "");
        const res = (q.blanks || []).map((b, i) => isFillCorrect(draft[i], b));
        sessionFillGraded[q.id] = res;
        recordObjectiveOutcome(q, res.every(Boolean));
        renderPracticeStage();
      } else if (act === "hint") {
        sessionFillHinted[q.id] = true;
        renderPracticeStage();
      } else if (act === "reveal") {
        sessionCalcRevealed.add(q.id);
        renderPracticeStage();
      } else if (act === "cloak-all") {
        sessionFillCloak[q.id] = new Set((q.blanks || []).map((_, i) => i));
        sessionCalcRevealed.add(q.id);
        renderPracticeStage();
      } else if (act === "cloak-hide") {
        sessionFillCloak[q.id] = new Set();
        sessionCalcRevealed.delete(q.id);
        renderPracticeStage();
      }
      return;
    }

    // Calc reveal
    if (btn.dataset.calcReveal) {
      const id = btn.dataset.calcReveal;
      if (sessionCalcRevealed.has(id)) sessionCalcRevealed.delete(id);
      else sessionCalcRevealed.add(id);
      renderPracticeStage();
      return;
    }

    // Mock exam actions
    if (btn.dataset.startExam) { startMockExam(btn.dataset.startExam); return; }
    if (btn.id === "btnSubmitExam") {
      if (confirm("确认交卷并批改全部客观题吗？")) submitMockExam();
      return;
    }
    if (btn.id === "btnExitExam") {
      if (!activeExam?.submitted && !confirm("考试尚未交卷，确定退出吗？")) return;
      clearInterval(examTimer);
      activeExam = null;
      renderExamView();
      return;
    }
    if (btn.dataset.examMcq && activeExam && !activeExam.submitted) {
      activeExam.answers[btn.dataset.examMcq] = btn.dataset.val;
      renderActiveExam();
      return;
    }
    if (btn.dataset.examTf && activeExam && !activeExam.submitted) {
      activeExam.answers[btn.dataset.examTf] = btn.dataset.val === "true";
      renderActiveExam();
      return;
    }

    // Flashcard actions
    if (btn.id === "fcCardBox" || btn.id === "btnFcFlip") {
      fcFlipped = !fcFlipped;
      renderFlashcardStage();
      return;
    }
    if (btn.id === "btnFcPrev" && fcIdx > 0) { fcIdx--; fcFlipped = false; renderFlashcardStage(); return; }
    if (btn.id === "btnFcNext" && fcIdx < fcList.length - 1) { fcIdx++; fcFlipped = false; renderFlashcardStage(); return; }
    if (btn.id === "btnFcDone" && fcList[fcIdx]) {
      const id = fcList[fcIdx].id;
      if (state.fcDone.includes(id)) state.fcDone = state.fcDone.filter((x) => x !== id);
      else state.fcDone.push(id);
      saveState();
      renderFlashcardStage();
      return;
    }

    // Mistakes pool actions
    if (btn.dataset.gotoQ) {
      const qid = btn.dataset.gotoQ;
      practiceFilters = { chapter: "all", type: "all", source: "all", status: "all" };
      searchKeyword = "";
      switchView("practice");
      applyPracticeFilters(qid);
      renderPracticeStage();
      return;
    }
    if (btn.dataset.removePool) {
      const qid = btn.dataset.removePool;
      if (activeMistakeSub === "mistakes") state.mistakes = state.mistakes.filter((x) => x !== qid);
      else state.bookmarks = state.bookmarks.filter((x) => x !== qid);
      saveState();
      renderMistakesView();
      return;
    }
  }

  function handleDelegatedInput(e) {
    const t = e.target;
    if (t.dataset.fillIdx !== undefined) {
      const q = practiceList[practiceIdx];
      if (!q) return;
      if (!sessionFillDraft[q.id]) sessionFillDraft[q.id] = (q.blanks || []).map(() => "");
      sessionFillDraft[q.id][Number(t.dataset.fillIdx)] = t.value;
    } else if (t.dataset.scratchQ) {
      sessionScratch[t.dataset.scratchQ] = t.value;
    } else if (t.dataset.examFill && activeExam) {
      const qid = t.dataset.examFill;
      if (!activeExam.answers[qid]) activeExam.answers[qid] = [];
      activeExam.answers[qid][Number(t.dataset.idx)] = t.value;
    } else if (t.dataset.examCalc && activeExam) {
      activeExam.answers[t.dataset.examCalc] = t.value;
    }
  }

  function handleDelegatedChange(e) {
    const t = e.target;
    if (t.dataset.stepQ) {
      const qid = t.dataset.stepQ;
      const idx = Number(t.dataset.stepIdx);
      if (!sessionCalcSteps[qid]) sessionCalcSteps[qid] = new Set();
      if (t.checked) sessionCalcSteps[qid].add(idx);
      else sessionCalcSteps[qid].delete(idx);
      if (currentView === "practice") renderPracticeStage();
    }
  }

  function handleKeyboard(e) {
    const tag = (e.target.tagName || "").toLowerCase();
    const typing = tag === "input" || tag === "textarea" || tag === "select";

    if (currentView === "flashcard" && !typing) {
      if (e.code === "Space") { e.preventDefault(); fcFlipped = !fcFlipped; renderFlashcardStage(); }
      else if (e.key === "ArrowLeft" && fcIdx > 0) { fcIdx--; fcFlipped = false; renderFlashcardStage(); }
      else if (e.key === "ArrowRight" && fcIdx < fcList.length - 1) { fcIdx++; fcFlipped = false; renderFlashcardStage(); }
      return;
    }

    if (currentView !== "practice" || typing || !practiceList.length) return;
    const q = practiceList[practiceIdx];
    if (!q) return;

    if (e.key === "ArrowLeft" && practiceIdx > 0) {
      practiceIdx--; renderPracticeStage(); window.scrollTo({ top: 0, behavior: "smooth" });
    } else if (e.key === "ArrowRight" && practiceIdx < practiceList.length - 1) {
      practiceIdx++; renderPracticeStage(); window.scrollTo({ top: 0, behavior: "smooth" });
    } else if (q.type === "mcq" && !sessionObjAns[q.id]) {
      const map = { a: "A", b: "B", c: "C", d: "D", "1": "A", "2": "B", "3": "C", "4": "D" };
      const pick = map[e.key.toLowerCase()];
      if (pick) {
        sessionObjAns[q.id] = pick;
        recordObjectiveOutcome(q, pick === q.answer);
        renderPracticeStage();
      }
    } else if (q.type === "tf" && sessionObjAns[q.id] === undefined) {
      const k = e.key.toLowerCase();
      if (k === "t" || k === "1") { sessionObjAns[q.id] = true; recordObjectiveOutcome(q, q.answer === true); renderPracticeStage(); }
      else if (k === "f" || k === "2") { sessionObjAns[q.id] = false; recordObjectiveOutcome(q, q.answer === false); renderPracticeStage(); }
    } else if (e.key === "Enter" && q.type === "calc") {
      sessionCalcRevealed.add(q.id);
      renderPracticeStage();
    } else if (e.key.toLowerCase() === "m") {
      if (state.mastered.includes(q.id)) state.mastered = state.mastered.filter((x) => x !== q.id);
      else { state.mastered.push(q.id); state.mistakes = state.mistakes.filter((x) => x !== q.id); }
      saveState();
      renderPracticeStage();
    } else if (e.key.toLowerCase() === "b") {
      if (state.bookmarks.includes(q.id)) state.bookmarks = state.bookmarks.filter((x) => x !== q.id);
      else state.bookmarks.push(q.id);
      saveState();
      renderPracticeStage();
    }
  }

  /* ===== Boot ===== */
  applyTheme();
  populateFilterDropdowns();
  bindEvents();
  updateGlobalCounters();
  renderDashboard();
})();
