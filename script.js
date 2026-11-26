/* =============================================================
   script.js — منطق سامانهٔ آموزش هوشمند «از من تا خدا»
   Vanilla JavaScript — بدون هیچ فریم‌ورک
   ============================================================= */
(function () {
  'use strict';

  /* ---------------------------------------------------------
     ۱. ابزارهای پایه
     --------------------------------------------------------- */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.prototype.slice.call((root || document).querySelectorAll(sel));

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function toFa(value) {
    return String(value).replace(/\d/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'[d]; });
  }

  function faDate(iso) {
    try {
      return new Date(iso).toLocaleDateString('fa-IR', {
        year: 'numeric', month: 'long', day: 'numeric'
      });
    } catch (e) { return '—'; }
  }

  function faTime(iso) {
    try {
      return new Date(iso).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' });
    } catch (e) { return ''; }
  }

  function faDuration(seconds) {
    const s = Math.max(0, Math.round(seconds || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    if (m === 0) return toFa(r) + ' ثانیه';
    return toFa(m) + ' دقیقه و ' + toFa(r) + ' ثانیه';
  }

  function shuffle(list) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  function clamp(n, min, max) { return Math.min(max, Math.max(min, n)); }

  /* ذخیره‌سازی امن */
  const store = {
    get: function (key, fallback) {
      try {
        const raw = localStorage.getItem('amtg.' + key);
        return raw == null ? fallback : JSON.parse(raw);
      } catch (e) { return fallback; }
    },
    set: function (key, value) {
      try { localStorage.setItem('amtg.' + key, JSON.stringify(value)); return true; }
      catch (e) { return false; }
    },
    remove: function (key) {
      try { localStorage.removeItem('amtg.' + key); } catch (e) { /* بی‌اثر */ }
    }
  };

  let toastTimer = null;
  function toast(message) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 3200);
  }

  /* ---------------------------------------------------------
     ۲. وضعیت برنامه
     --------------------------------------------------------- */
  const state = {
    theme: store.get('theme', 'light'),
    read: store.get('read', {}),          // { lessonId: [qid, ...] }
    marks: store.get('marks', []),        // [qid, ...]
    history: store.get('history', []),    // نتایج آزمون‌ها
    lastLesson: store.get('lastLesson', null),
    draft: store.get('draft', null),      // آزمون نیمه‌تمام
    exam: null,                           // آزمون در حال اجرا
    lessonQuery: '',
    onlyMarked: false,
    reviewFilter: 'all'
  };

  let activeSetup = null;      // تنظیمات آزمونِ در حال ساخت
  let suppressScroll = false;  // جلوگیری از پرش صفحه هنگام جست‌وجو

  function persistProgress() {
    store.set('read', state.read);
    store.set('marks', state.marks);
    store.set('history', state.history);
    store.set('lastLesson', state.lastLesson);
  }

  function lessonById(id) {
    return LESSONS.filter(function (l) { return l.id === Number(id); })[0] || null;
  }

  function readCount(lessonId) {
    return (state.read[lessonId] || []).length;
  }

  function lessonProgress(lesson) {
    return Math.round((readCount(lesson.id) / lesson.questions.length) * 100);
  }

  function totalRead() {
    return LESSONS.reduce(function (sum, l) { return sum + readCount(l.id); }, 0);
  }

  function overallProgress() {
    return Math.round((totalRead() / TOTAL_QUESTIONS) * 100);
  }

  function markRead(lessonId, qid) {
    const arr = state.read[lessonId] || (state.read[lessonId] = []);
    if (arr.indexOf(qid) === -1) {
      arr.push(qid);
      persistProgress();
    }
  }

  function bestScore() {
    if (!state.history.length) return null;
    return state.history.reduce(function (best, r) {
      return r.score > best ? r.score : best;
    }, -1);
  }

  function lastResult() {
    return state.history.length ? state.history[state.history.length - 1] : null;
  }

  /* ---------------------------------------------------------
     ۳. تصحیح هوشمند پاسخ‌های تشریحی
     --------------------------------------------------------- */
  const STOPWORDS = [
    'و', 'در', 'به', 'از', 'که', 'را', 'این', 'آن', 'با', 'برای', 'است', 'بود', 'می', 'شود',
    'کند', 'کنند', 'هست', 'یا', 'اما', 'تا', 'یعنی', 'خود', 'ما', 'او', 'آنها', 'شود', 'شد',
    'باید', 'دارد', 'داشته', 'شدن', 'های', 'هایی', 'کردن', 'می‌شود', 'می‌کند', 'نیز', 'هم'
  ];

  function normalizeText(text) {
    return String(text || '')
      .replace(/[\u064B-\u0652\u0640]/g, '')
      .replace(/[يئ]/g, 'ی')
      .replace(/ك/g, 'ک')
      .replace(/[«»"'\.,،؛:!\?؟\(\)\[\]\{\}…\-–—]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function tokens(text) {
    return normalizeText(text)
      .split(' ')
      .filter(function (w) { return w.length > 1 && STOPWORDS.indexOf(w) === -1; });
  }

  /**
   * مقایسهٔ پاسخ دانش‌آموز با پاسخ مرجع بر پایهٔ کلیدواژه‌ها و پوشش واژگانی.
   * خروجی: { status: 'blank'|'correct'|'wrong'|'review', match: 0..1 }
   */
  function gradeEssay(student, reference, keywords) {
    const raw = String(student || '').trim();
    if (!raw) return { status: 'blank', match: 0 };

    const normStudent = normalizeText(raw);
    const refTokens = tokens(reference);
    const studentTokens = tokens(raw);
    const keyList = (keywords || []).map(normalizeText).filter(Boolean);

    let keyHits = 0;
    keyList.forEach(function (key) {
      const parts = key.split(' ').filter(function (w) { return w.length > 1; });
      const hit = normStudent.indexOf(key) !== -1 ||
        (parts.length > 1 && parts.every(function (p) { return normStudent.indexOf(p) !== -1; }));
      if (hit) keyHits++;
    });
    const keyScore = keyList.length ? keyHits / keyList.length : 0;

    const studentSet = {};
    studentTokens.forEach(function (t) { studentSet[t] = true; });
    let coverHits = 0;
    const uniqRef = refTokens.filter(function (t, i) { return refTokens.indexOf(t) === i; });
    uniqRef.forEach(function (t) { if (studentSet[t]) coverHits++; });
    const coverScore = uniqRef.length ? coverHits / uniqRef.length : 0;

    const match = clamp(0.62 * keyScore + 0.38 * coverScore, 0, 1);

    let status;
    if (match >= 0.52 && raw.length >= 6) status = 'correct';
    else if (match <= 0.22) status = 'wrong';
    else status = 'review';   // قابل تشخیص نیست → نیازمند بررسی دستی

    return { status: status, match: Math.round(match * 100) };
  }

  /* ---------------------------------------------------------
     ۴. مسیریابی
     --------------------------------------------------------- */
  function currentRoute() {
    const hash = window.location.hash || '#/';
    return hash.replace(/^#/, '');
  }

  function router() {
    const route = currentRoute();
    const parts = route.split('/').filter(Boolean);
    closeMenu();
    if (state.exam && parts[0] !== 'take') {
      // آزمون باز است؛ اجازهٔ خروج خواسته می‌شود
      if (!confirmExitExam()) {
        window.location.hash = '#/take';
        return;
      }
      teardownExam(false);
    }

    let view;
    if (parts[0] === 'lesson' && parts[1]) view = viewLesson(parts[1]);
    else if (parts[0] === 'lessons') view = viewLessons();
    else if (parts[0] === 'exams') view = viewExams();
    else if (parts[0] === 'exam' && parts[1]) view = viewExamSetup(parts[1]);
    else if (parts[0] === 'take') view = viewTake();
    else if (parts[0] === 'result') view = viewResult();
    else if (parts[0] === 'history') view = viewHistory();
    else if (parts[0] === 'about') view = viewAbout();
    else view = viewHome();

    activeSetup = null;
    const app = $('#app');
    app.innerHTML = view.html;
    if (typeof view.after === 'function') view.after();
    updateNav(route);
    observeReveals();
    if (!suppressScroll) window.scrollTo({ top: 0, behavior: 'auto' });
    suppressScroll = false;
  }

  function updateNav(route) {
    const map = {
      '/': 'home', '/lessons': 'lessons', '/exams': 'exams',
      '/history': 'history', '/about': 'about'
    };
    const key = route.split('?')[0].split('/').filter(Boolean);
    const target = '/' + (key[0] || '');
    $$('.nav-link').forEach(function (link) {
      const r = link.getAttribute('data-route');
      link.classList.toggle('active', r === target || (r === '/lessons' && target === '/lesson') ||
        (r === '/exams' && (target === '/exam' || target === '/take')) || (r === '/history' && target === '/result'));
    });
    void map;
  }

  /* ---------------------------------------------------------
     ۵. اجزای مشترک
     --------------------------------------------------------- */
  function progressBlock(percent, label) {
    return '' +
      '<div class="progress-track"><div class="progress-fill" style="width:' + percent + '%"></div></div>' +
      (label ? '<div class="mini-note">' + label + '</div>' : '');
  }

  function lessonRows() {
    return LESSONS.map(function (lesson) {
      const p = lessonProgress(lesson);
      return '' +
        '<article class="lesson-row reveal">' +
          '<div class="lesson-index serif">' + toFa(lesson.questions.length) + '</div>' +
          '<div>' +
            '<p class="lesson-theme">درس ' + lesson.number + ' · ' + esc(lesson.theme) + '</p>' +
            '<h3 class="lesson-title"><a href="#/lesson/' + lesson.id + '">' + esc(lesson.title) + '</a></h3>' +
            '<p class="lesson-desc">' + esc(lesson.summary) + '</p>' +
          '</div>' +
          '<div class="lesson-side">' +
            '<div class="lesson-meta">' +
              '<span><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 5.5h11a3 3 0 0 1 3 3V19H7a3 3 0 0 1-3-3z"/><path d="M18 8h2v11h-2"/></svg>' + toFa(lesson.questions.length) + ' سؤال</span>' +
              '<span><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8.2"/><path d="M12 7.4V12l3 2"/></svg>' + esc(lesson.pages) + '</span>' +
            '</div>' +
            progressBlock(p, 'پیشرفت مطالعه: ' + toFa(p) + '٪') +
            '<div style="display:flex;gap:.55rem;flex-wrap:wrap">' +
              '<a class="btn btn-primary btn-sm" href="#/lesson/' + lesson.id + '">مطالعهٔ درس</a>' +
              '<a class="btn btn-ghost btn-sm" href="#/exam/' + lesson.id + '">آزمون درس</a>' +
            '</div>' +
          '</div>' +
        '</article>';
    }).join('');
  }

  function historyTable(list) {
    if (!list.length) {
      return '<div class="empty-state">' +
        '<h3>هنوز آزمونی ثبت نشده است</h3>' +
        '<p>پس از نخستین آزمون، کارنامه و نمودار پیشرفت شما اینجا نمایش داده می‌شود.</p>' +
        '<a class="btn btn-gold btn-sm" href="#/exams">ساخت نخستین آزمون</a>' +
        '</div>';
    }
    const rows = list.slice().reverse().map(function (r, i) {
      const cls = r.score >= 15 ? '' : (r.score >= 10 ? 'mid' : 'low');
      return '<tr>' +
        '<td class="num">' + toFa(list.length - i) + '</td>' +
        '<td>' + esc(r.lessonTitle) + '</td>' +
        '<td>' + esc(r.typeLabel) + '</td>' +
        '<td><span class="score-pill ' + cls + '">' + toFa(r.score.toFixed(1)) + '</span></td>' +
        '<td class="num">' + toFa(r.percent) + '٪</td>' +
        '<td class="num">' + faDate(r.date) + ' — ' + faTime(r.date) + '</td>' +
        '<td><button class="btn btn-soft btn-sm" data-action="view-result" data-id="' + esc(r.id) + '">مشاهده</button></td>' +
        '</tr>';
    }).join('');

    return '<div class="table-wrap"><table class="history">' +
      '<thead><tr><th>ردیف</th><th>درس</th><th>نوع آزمون</th><th>نمره از ۲۰</th><th>درصد</th><th>تاریخ</th><th>کارنامه</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>';
  }

  function chartBlock(list) {
    const recent = list.slice(-8);
    if (!recent.length) {
      return '<div class="empty-state"><h3>نمودار پیشرفت</h3><p>با برگزاری آزمون، روند نمره‌های شما ترسیم می‌شود.</p></div>';
    }
    const best = Math.max.apply(null, recent.map(function (r) { return r.score; }));
    const cols = recent.map(function (r) {
      const h = Math.max(6, Math.round((r.score / 20) * 100));
      return '<div class="chart-col">' +
        '<div class="chart-bar ' + (r.score === best ? 'best' : '') + '" style="height:' + h + '%">' +
        '<span>' + toFa(r.score.toFixed(1)) + '</span></div>' +
        '<div class="chart-label">' + esc(r.lessonTitle) + '<br>' + faDate(r.date) + '</div>' +
        '</div>';
    }).join('');
    return '<div class="chart">' + cols + '</div>';
  }

  /* ---------------------------------------------------------
     ۶. نماها
     --------------------------------------------------------- */
  function viewHome() {
    const progress = overallProgress();
    const last = lastResult();
    const best = bestScore();
    const lastLesson = state.lastLesson ? lessonById(state.lastLesson) : null;
    const lastReadQ = lastLesson ? (state.read[lastLesson.id] || []) : [];
    const lastQuestion = lastLesson && lastReadQ.length
      ? lastLesson.questions.filter(function (q) { return q.id === lastReadQ[lastReadQ.length - 1]; })[0]
      : null;

    const html = '' +
      '<section class="hero">' +
        '<div class="container hero-grid">' +
          '<div>' +
            '<p class="eyebrow">سامانهٔ آموزش هوشمند · ' + esc(BOOK.grade) + '</p>' +
            '<h1 class="hero-title">از <span class="accent">من</span> تا خدا<br>مسیر مطالعه، آزمون و پیشرفت</h1>' +
            '<p class="lead">' + esc(BOOK.intro) + '</p>' +
            '<div class="hero-actions">' +
              '<a class="btn btn-primary" href="#/lessons">' +
                '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M4 5.5h11a3 3 0 0 1 3 3V19H7a3 3 0 0 1-3-3z"/><path d="M18 8h2v11h-2"/></svg>' +
                'شروع مطالعه</a>' +
              '<a class="btn btn-gold" href="#/exams">' +
                '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M6 3.6h12a1.6 1.6 0 0 1 1.6 1.6v14.2l-3.2-2.2-3 2.2-3-2.2-3.2 2.2V5.2A1.6 1.6 0 0 1 6 3.6z"/><path d="M8.6 8.6h7M8.6 12.2h7"/></svg>' +
                'ورود به آزمون</a>' +
              (last ? '<a class="btn btn-ghost" href="#/result">مشاهدهٔ آخرین کارنامه</a>' : '') +
            '</div>' +
          '</div>' +

          '<aside class="hero-figure">' +
            '<div class="figure-top">' +
              '<div class="figure-num num">' + toFa(TOTAL_QUESTIONS) + '</div>' +
              '<div class="figure-caption">سؤال و پاسخ<br>از چهار درس نخست</div>' +
            '</div>' +
            '<div class="figure-rule"></div>' +
            '<div class="figure-list">' +
              '<div class="figure-row"><span>کتاب درسی</span><strong>از من تا خدا — تربیت دینی</strong></div>' +
              '<div class="figure-row"><span>تعداد درس‌های موجود</span><strong class="num">' + toFa(LESSONS.length) + ' درس</strong></div>' +
              '<div class="figure-row"><span>میزان پیشرفت مطالعه</span><strong class="num">' + toFa(progress) + '٪</strong></div>' +
              '<div class="figure-row"><span>آخرین درس مطالعه‌شده</span><strong>' + (lastLesson ? 'درس ' + lastLesson.number + ' — ' + esc(lastLesson.title) : 'هنوز آغاز نشده') + '</strong></div>' +
              '<div class="figure-row"><span>آخرین نمرهٔ آزمون</span><strong class="num">' + (last ? toFa(last.score.toFixed(1)) + ' از ۲۰' : '—') + '</strong></div>' +
            '</div>' +
          '</aside>' +
        '</div>' +

        '<div class="container">' +
          '<div class="stat-strip">' +
            '<div class="stat"><span class="stat-label">تعداد درس‌ها</span><div class="stat-value num">' + toFa(LESSONS.length) + '<span class="unit">درس</span></div><div class="stat-hint">درس یکم تا چهارم</div></div>' +
            '<div class="stat"><span class="stat-label">کل سؤالات</span><div class="stat-value num">' + toFa(TOTAL_QUESTIONS) + '<span class="unit">سؤال</span></div><div class="stat-hint">تستی و تشریحی</div></div>' +
            '<div class="stat"><span class="stat-label">پیشرفت مطالعه</span><div class="stat-value num">' + toFa(progress) + '<span class="unit">درصد</span></div><div class="stat-hint">' + toFa(totalRead()) + ' از ' + toFa(TOTAL_QUESTIONS) + ' سؤال مطالعه شده</div></div>' +
            '<div class="stat"><span class="stat-label">بهترین نمره</span><div class="stat-value num">' + (best != null ? toFa(best.toFixed(1)) : '—') + '<span class="unit">از ۲۰</span></div><div class="stat-hint">' + (last ? 'آخرین آزمون: ' + faDate(last.date) : 'هنوز آزمونی ثبت نشده') + '</div></div>' +
          '</div>' +
        '</div>' +
      '</section>' +

      '<section class="section">' +
        '<div class="container">' +
          '<div class="section-head">' +
            '<div><p class="eyebrow">فهرست درس‌ها</p><h2>چهار درس نخستِ «از من تا خدا»</h2></div>' +
            '<p class="section-note">هر درس صفحهٔ اختصاصی خود را دارد: متن آموزشی، سؤال‌های شماره‌گذاری‌شده، پاسخ مرجع، جست‌وجو و آزمون همان درس.</p>' +
          '</div>' +
          '<div class="lesson-list">' + lessonRows() + '</div>' +
        '</div>' +
      '</section>' +

      '<section class="section">' +
        '<div class="container">' +
          '<div class="section-head">' +
            '<div><p class="eyebrow">کارنامه</p><h2>روند پیشرفت شما</h2></div>' +
            '<p class="section-note">نمره‌ها، درصد موفقیت و زمان صرف‌شده برای هر آزمون ذخیره می‌شود و در این نمودار دیده می‌شود.</p>' +
          '</div>' +
          '<div class="grid-2">' +
            '<div class="card"><h3 class="card-title">نمودار نمره‌های اخیر</h3><p class="card-note">ستون طلایی، بهترین نمرهٔ ثبت‌شده است.</p>' + chartBlock(state.history) + '</div>' +
            '<div class="card">' +
              '<h3 class="card-title">آخرین عملکرد</h3>' +
              (last
                ? '<div class="summary-list" style="margin-top:1rem">' +
                    '<div class="summary-row"><span>درس</span><strong>' + esc(last.lessonTitle) + '</strong></div>' +
                    '<div class="summary-row"><span>نوع آزمون</span><strong>' + esc(last.typeLabel) + '</strong></div>' +
                    '<div class="summary-row"><span>نمره از ۲۰</span><strong class="num">' + toFa(last.score.toFixed(1)) + '</strong></div>' +
                    '<div class="summary-row"><span>پاسخ‌های صحیح</span><strong class="num">' + toFa(last.correct) + ' از ' + toFa(last.total) + '</strong></div>' +
                    '<div class="summary-row"><span>زمان صرف‌شده</span><strong class="num">' + faDuration(last.duration) + '</strong></div>' +
                  '</div>' +
                  '<div style="display:flex;gap:.65rem;flex-wrap:wrap;margin-top:1.15rem">' +
                    '<a class="btn btn-primary btn-sm" href="#/result">مشاهدهٔ کارنامه</a>' +
                    '<a class="btn btn-ghost btn-sm" href="#/history">تاریخچهٔ آزمون‌ها</a>' +
                  '</div>'
                : '<div class="empty-state" style="margin-top:1rem">' +
                    '<h3>هنوز آزمونی برگزار نکرده‌اید</h3>' +
                    '<p>از هر درس می‌توانید آزمون تستی، تشریحی یا ترکیبی بسازید.</p>' +
                    '<a class="btn btn-gold btn-sm" href="#/exams">ساخت آزمون</a>' +
                  '</div>') +
              (lastQuestion ? '<div class="mini-note" style="margin-top:1.25rem">آخرین سؤال مطالعه‌شده: «' + esc(lastQuestion.text) + '»</div>' : '') +
            '</div>' +
          '</div>' +
        '</div>' +
      '</section>';

    return { html: html };
  }

  function viewLessons() {
    return {
      html: '' +
        '<section class="section" style="padding-top:3rem">' +
          '<div class="container">' +
            '<div class="breadcrumb"><a href="#/">خانه</a><span class="sep">/</span><span>درس‌ها</span></div>' +
            '<div class="section-head">' +
              '<div><p class="eyebrow">فهرست کامل</p><h2>درس‌های کتاب «از من تا خدا»</h2></div>' +
              '<p class="section-note">برای مطالعه، روی عنوان هر درس بزنید. پیشرفت مطالعهٔ شما به‌صورت خودکار ذخیره می‌شود.</p>' +
            '</div>' +
            '<div class="lesson-list">' + lessonRows() + '</div>' +
            '<div class="card" style="margin-top:2.25rem">' +
              '<h3 class="card-title">چگونه مطالعه کنیم؟</h3>' +
              '<div class="objectives" style="margin-top:1rem">' +
                '<li>ابتدا متن آموزشی هر درس را با دقت بخوانید و نکته‌های کلیدی را در ذهن بسپارید.</li>' +
                '<li>پرسش‌ها را یکی‌یکی باز کنید و پیش از دیدن پاسخ، خودتان پاسخ دهید.</li>' +
                '<li>سؤال‌های مهم را نشانه‌گذاری کنید تا در مرور پایانی سریع‌تر پیدایشان کنید.</li>' +
                '<li>در پایان، آزمون همان درس را بسازید و عملکرد خود را در کارنامه بسنجید.</li>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</section>'
    };
  }

  function viewLesson(id) {
    const lesson = lessonById(id);
    if (!lesson) return viewNotFound('درس موردنظر پیدا نشد.');

    if (state.lastLesson && Number(state.lastLesson) !== lesson.id) {
      state.lessonQuery = '';
      state.onlyMarked = false;
    }

    state.lastLesson = lesson.id;
    persistProgress();

    const query = normalizeText(state.lessonQuery);
    const visible = lesson.questions.filter(function (q) {
      if (state.onlyMarked && state.marks.indexOf(q.id) === -1) return false;
      if (!query) return true;
      return normalizeText(q.text).indexOf(query) !== -1 ||
        normalizeText(q.answer).indexOf(query) !== -1;
    });

    const qaHtml = visible.length ? visible.map(function (q, i) {
      const idx = lesson.questions.indexOf(q) + 1;
      const marked = state.marks.indexOf(q.id) !== -1;
      const keywords = (q.keywords || []).map(function (k) {
        return '<span class="chip chip-gold">' + esc(k) + '</span>';
      }).join('');
      return '' +
        '<article class="qa-item ' + (marked ? 'marked' : '') + '" id="qa-' + esc(q.id) + '" data-qid="' + esc(q.id) + '">' +
          '<button class="qa-head" type="button" data-action="toggle-qa" aria-expanded="false">' +
            '<span class="qa-num num">' + toFa(idx) + '</span>' +
            '<span class="qa-text">' + esc(q.text) + '</span>' +
            '<span class="qa-tools">' +
              '<span class="mark-btn ' + (marked ? 'on' : '') + '" data-action="toggle-mark" data-qid="' + esc(q.id) + '" role="button" tabindex="0" aria-label="نشانه‌گذاری سؤال" title="نشانه‌گذاری سؤال مهم">' +
                '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M7 3.8h10a1 1 0 0 1 1 1v15.4l-6-4-6 4V4.8a1 1 0 0 1 1-1z"/></svg>' +
              '</span>' +
              '<svg class="chev" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9.5 12 15.5 18 9.5"/></svg>' +
            '</span>' +
          '</button>' +
          '<div class="qa-body"><div class="qa-body-inner">' +
            '<div class="answer-box">' +
              '<div class="label">پاسخ مرجع کتاب</div>' +
              '<p class="serif">' + esc(q.answer) + '</p>' +
            '</div>' +
            (q.options ? '<div class="answer-box"><div class="label">گزینه‌های پرسش</div><p>' + q.options.map(function (o, k) {
              return '<span class="chip ' + (k === q.correct ? 'chip-ok' : '') + '">' + ['الف', 'ب', 'ج', 'د'][k] + ') ' + esc(o) + '</span> ';
            }).join('') + '</p></div>' : '') +
            (keywords ? '<div class="keyword-row"><span class="chip">کلیدواژه‌های تصحیح:</span>' + keywords + '</div>' : '') +
          '</div></div>' +
        '</article>';
    }).join('') : '<div class="empty-state"><h3>پرسشی با این جست‌وجو یافت نشد</h3><p>عبارت دیگری را امتحان کنید یا فیلتر «فقط نشانه‌دار» را خاموش کنید.</p></div>';

    const contentHtml = lesson.content.map(function (block) {
      return '<section class="content-block reveal">' +
        '<h3>' + esc(block.heading) + '</h3>' +
        '<p class="serif">' + esc(block.body) + '</p>' +
        '</section>';
    }).join('');

    const railItems = lesson.questions.map(function (q, i) {
      const isRead = (state.read[lesson.id] || []).indexOf(q.id) !== -1;
      return '<button class="rail-item ' + (isRead ? 'read' : '') + '" data-action="goto-qa" data-qid="' + esc(q.id) + '">' +
        '<span class="rail-dot"></span><span class="t">' + toFa(i + 1) + '. ' + esc(q.text.slice(0, 26)) + '…</span></button>';
    }).join('');

    const p = lessonProgress(lesson);

    const html = '' +
      '<section class="section" style="padding-top:2.25rem">' +
        '<div class="container">' +
          '<div class="breadcrumb"><a href="#/">خانه</a><span class="sep">/</span><a href="#/lessons">درس‌ها</a><span class="sep">/</span><span>درس ' + lesson.number + '</span></div>' +

          '<header class="lesson-header">' +
            '<p class="theme">درس ' + lesson.number + ' · ' + esc(lesson.theme) + ' · ' + esc(lesson.pages) + '</p>' +
            '<h1>' + esc(lesson.title) + '</h1>' +
            '<p>' + esc(lesson.summary) + '</p>' +
            '<div class="hero-actions">' +
              '<a class="btn btn-gold" href="#/exam/' + lesson.id + '">' +
                '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M6 3.6h12a1.6 1.6 0 0 1 1.6 1.6v14.2l-3.2-2.2-3 2.2-3-2.2-3.2 2.2V5.2A1.6 1.6 0 0 1 6 3.6z"/></svg>' +
                'شروع آزمون همین درس</a>' +
              '<button class="btn btn-ghost" data-action="jump-study">رفتن به سؤال‌ها</button>' +
            '</div>' +
          '</header>' +

          '<div class="lesson-layout">' +
            '<div>' +
              '<section class="content-block reveal">' +
                '<h3>اهداف یادگیری</h3>' +
                '<ul class="objectives">' + lesson.objectives.map(function (o) { return '<li>' + esc(o) + '</li>'; }).join('') + '</ul>' +
              '</section>' +
              contentHtml +

              '<div class="toolbar" id="studyToolbar">' +
                '<div class="search-box">' +
                  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="11" cy="11" r="6.4"/><path d="M15.8 15.8 20 20"/></svg>' +
                  '<input type="search" id="qaSearch" placeholder="جست‌وجو بین سؤال‌ها و پاسخ‌ها…" value="' + esc(state.lessonQuery) + '" aria-label="جست‌وجو بین سؤال‌ها">' +
                '</div>' +
                '<button class="toggle-btn ' + (state.onlyMarked ? 'on' : '') + '" data-action="toggle-only-marked">' +
                  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M7 3.8h10a1 1 0 0 1 1 1v15.4l-6-4-6 4V4.8a1 1 0 0 1 1-1z"/></svg>فقط سؤال‌های نشانه‌دار</button>' +
                '<button class="toggle-btn" data-action="expand-all">باز کردن همهٔ پاسخ‌ها</button>' +
              '</div>' +

              '<div class="qa-list" id="qaList">' + qaHtml + '</div>' +
            '</div>' +

            '<aside class="rail">' +
              '<h4>خط‌کش سؤال‌ها</h4>' +
              '<div class="rail-items">' + railItems + '</div>' +
              '<div class="rail-foot">' +
                '<div class="num" style="font-size:.86rem;color:var(--muted)">' + toFa(readCount(lesson.id)) + ' از ' + toFa(lesson.questions.length) + ' سؤال مطالعه شده</div>' +
                progressBlock(p, toFa(p) + '٪ پیشرفت مطالعه') +
                '<a class="btn btn-primary btn-sm btn-block" href="#/exam/' + lesson.id + '">آزمون این درس</a>' +
              '</div>' +
            '</aside>' +
          '</div>' +
        '</div>' +
      '</section>';

    return {
      html: html,
      after: function () {
        const input = $('#qaSearch');
        if (input) {
          input.addEventListener('input', function (e) {
            state.lessonQuery = e.target.value;
            const pos = e.target.selectionStart;
            suppressScroll = true;
            router();
            const again = $('#qaSearch');
            if (again) { again.focus(); again.setSelectionRange(pos, pos); }
          });
        }
        $$('.qa-item').forEach(function (item) {
          const mark = $('.mark-btn', item);
          if (mark) {
            mark.addEventListener('keydown', function (e) {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                mark.click();
              }
            });
          }
        });
      }
    };
  }

  function viewExams() {
    const cards = LESSONS.map(function (lesson) {
      const attempts = state.history.filter(function (r) { return r.lessonId === lesson.id; });
      const best = attempts.length ? Math.max.apply(null, attempts.map(function (r) { return r.score; })) : null;
      return '<article class="card reveal">' +
        '<p class="eyebrow">درس ' + lesson.number + '</p>' +
        '<h3 class="card-title">' + esc(lesson.title) + '</h3>' +
        '<p class="card-note">' + esc(lesson.theme) + '</p>' +
        '<div class="summary-list" style="margin:1.15rem 0 1.35rem">' +
          '<div class="summary-row"><span>سؤال‌های موجود</span><strong class="num">' + toFa(lesson.questions.length) + '</strong></div>' +
          '<div class="summary-row"><span>تعداد آزمون‌ها</span><strong class="num">' + toFa(attempts.length) + '</strong></div>' +
          '<div class="summary-row"><span>بهترین نمره</span><strong class="num">' + (best != null ? toFa(best.toFixed(1)) : '—') + '</strong></div>' +
        '</div>' +
        '<a class="btn btn-primary btn-block" href="#/exam/' + lesson.id + '">ساخت آزمون</a>' +
        '</article>';
    }).join('');

    return {
      html: '' +
        '<section class="section" style="padding-top:3rem">' +
          '<div class="container">' +
            '<div class="breadcrumb"><a href="#/">خانه</a><span class="sep">/</span><span>آزمون‌ها</span></div>' +
            '<div class="section-head">' +
              '<div><p class="eyebrow">ساخت آزمون</p><h2>از کدام درس آزمون می‌دهید؟</h2></div>' +
              '<p class="section-note">سؤال‌های هر آزمون فقط از محتوای همان درس انتخاب می‌شود؛ می‌توانید نوع آزمون و تعداد سؤال‌ها را خودتان تعیین کنید.</p>' +
            '</div>' +
            '<div class="grid-2" style="grid-template-columns:repeat(auto-fit,minmax(290px,1fr))">' + cards + '</div>' +
          '</div>' +
        '</section>'
    };
  }

  function viewExamSetup(id) {
    const lesson = lessonById(id);
    if (!lesson) return viewNotFound('درس موردنظر پیدا نشد.');

    const mcqCount = lesson.questions.filter(function (q) { return q.type === 'mcq'; }).length;
    const essayCount = lesson.questions.length - mcqCount;

    const draftExists = state.draft && state.draft.lessonId === lesson.id;

    const html = '' +
      '<section class="section" style="padding-top:3rem">' +
        '<div class="container">' +
          '<div class="breadcrumb"><a href="#/">خانه</a><span class="sep">/</span><a href="#/exams">آزمون‌ها</a><span class="sep">/</span><span>' + esc(lesson.title) + '</span></div>' +

          (draftExists ? '<div class="card" style="border-color:var(--gold);margin-bottom:1.5rem">' +
            '<h3 class="card-title">آزمون نیمه‌تمام دارید</h3>' +
            '<p class="card-note">پاسخ‌های شما ذخیره شده است. می‌توانید از همان‌جا ادامه دهید یا آزمون تازه‌ای بسازید.</p>' +
            '<div style="display:flex;gap:.65rem;flex-wrap:wrap;margin-top:1rem">' +
              '<button class="btn btn-gold btn-sm" data-action="resume-exam">ادامهٔ آزمون قبلی</button>' +
              '<button class="btn btn-ghost btn-sm" data-action="discard-draft">شروع آزمون تازه</button>' +
            '</div></div>' : '') +

          '<div class="setup-grid">' +
            '<div class="card">' +
              '<p class="eyebrow">تنظیم آزمون</p>' +
              '<h2 style="font-size:1.75rem">' + esc(lesson.title) + '</h2>' +
              '<p class="card-note">درس ' + lesson.number + ' · ' + toFa(lesson.questions.length) + ' سؤال در بانک پرسش</p>' +

              '<div style="margin-top:1.85rem">' +
                '<span class="field-label">نوع آزمون</span>' +
                '<div class="segmented" id="typeSeg">' +
                  '<button class="seg-btn" data-type="mcq">فقط چهارگزینه‌ای</button>' +
                  '<button class="seg-btn" data-type="essay">فقط تشریحی</button>' +
                  '<button class="seg-btn active" data-type="mixed">ترکیبی</button>' +
                '</div>' +
              '</div>' +

              '<div style="margin-top:1.85rem">' +
                '<span class="field-label">تعداد سؤال‌ها</span>' +
                '<div class="stepper">' +
                  '<button type="button" data-action="count-down" aria-label="کاهش تعداد سؤال">−</button>' +
                  '<output id="countOut" class="num">۵</output>' +
                  '<button type="button" data-action="count-up" aria-label="افزایش تعداد سؤال">+</button>' +
                '</div>' +
                '<input class="range" type="range" id="countRange" min="1" max="' + lesson.questions.length + '" value="5">' +
                '<p class="mini-note">بین ۱ تا ' + toFa(lesson.questions.length) + ' سؤال. گزینه‌ها در هر بار آزمون به‌صورت تصادفی جابه‌جا می‌شوند.</p>' +
              '</div>' +

              '<div class="check-row">' +
                '<input type="checkbox" id="shuffleCheck" checked>' +
                '<label for="shuffleCheck">ترتیب سؤال‌ها را تصادفی کن</label>' +
              '</div>' +
              '<div class="check-row">' +
                '<input type="checkbox" id="timerCheck">' +
                '<label for="timerCheck">زمان‌دار برگزار شود (به‌ازای هر سؤال ۹۰ ثانیه)</label>' +
              '</div>' +

              '<button class="btn btn-primary btn-block" style="margin-top:1.75rem" data-action="start-exam" data-lesson="' + lesson.id + '">شروع آزمون</button>' +
            '</div>' +

            '<aside class="card">' +
              '<p class="eyebrow">خلاصهٔ آزمون</p>' +
              '<div class="summary-list">' +
                '<div class="summary-row"><span>سؤال‌های چهارگزینه‌ای درس</span><strong class="num">' + toFa(mcqCount) + '</strong></div>' +
                '<div class="summary-row"><span>سؤال‌های تشریحی درس</span><strong class="num">' + toFa(essayCount) + '</strong></div>' +
                '<div class="summary-row"><span>نمره‌دهی</span><strong>از ۲۰</strong></div>' +
                '<div class="summary-row"><span>صحیح</span><strong>نمرهٔ کامل</strong></div>' +
                '<div class="summary-row"><span>نیازمند بررسی</span><strong>خارج از نمرهٔ قطعی</strong></div>' +
              '</div>' +
              '<div class="card-note" style="margin-top:1.25rem">' +
                'پاسخ‌های تشریحی با سامانهٔ تصحیح هوشمند بر پایهٔ کلیدواژه‌ها و پوشش واژگانیِ پاسخ مرجع ارزیابی می‌شود. اگر پاسخی به‌روشنی قابل تشخیص نباشد، برای بررسی دستی نشانه‌گذاری می‌شود و در نمرهٔ قطعی محاسبه نمی‌شود.' +
              '</div>' +
            '</aside>' +
          '</div>' +
        '</div>' +
      '</section>';

    return {
      html: html,
      after: function () {
        const setup = { lessonId: lesson.id, type: 'mixed', count: Math.min(5, lesson.questions.length), shuffle: true, timer: false };
        const max = lesson.questions.length;

        function sync() {
          $('#countOut').textContent = toFa(setup.count);
          $('#countRange').value = setup.count;
          $$('.seg-btn').forEach(function (b) {
            b.classList.toggle('active', b.getAttribute('data-type') === setup.type);
          });
        }

        $('#typeSeg').addEventListener('click', function (e) {
          const btn = e.target.closest('.seg-btn');
          if (!btn) return;
          setup.type = btn.getAttribute('data-type');
          sync();
        });

        $('#countRange').addEventListener('input', function (e) {
          setup.count = clamp(Number(e.target.value), 1, max);
          sync();
        });

        activeSetup = { cfg: setup, max: max, sync: sync };
        sync();
      }
    };
  }

  function viewTake() {
    if (!state.exam) {
      return {
        html: '<section class="section"><div class="container"><div class="empty-state">' +
          '<h3>آزمون فعالی وجود ندارد</h3><p>از بخش آزمون‌ها می‌توانید آزمون تازه‌ای بسازید.</p>' +
          '<a class="btn btn-primary btn-sm" href="#/exams">ساخت آزمون</a></div></div></section>'
      };
    }
    return { html: '<div class="container"><div class="skeleton"><div class="skeleton-bar"></div></div></div>', after: renderExamShell };
  }

  /* ---------- آزمون ---------- */
  function startExam(lesson, setup) {
    let pool = lesson.questions.slice();
    if (setup.type === 'mcq') pool = pool.filter(function (q) { return q.type === 'mcq'; });
    if (setup.type === 'essay') pool = pool.filter(function (q) { return q.type === 'essay'; });
    if (setup.shuffle) pool = shuffle(pool);
    pool = pool.slice(0, clamp(setup.count, 1, pool.length || 1));

    if (!pool.length) {
      toast('سؤالی با این نوع در این درس موجود نیست.');
      return;
    }

    state.exam = {
      lessonId: lesson.id,
      lessonTitle: lesson.title,
      type: setup.type,
      typeLabel: setup.type === 'mcq' ? 'چهارگزینه‌ای' : (setup.type === 'essay' ? 'تشریحی' : 'ترکیبی'),
      items: pool.map(function (q) {
        return {
          id: q.id,
          type: q.type,
          text: q.text,
          answer: q.answer,
          keywords: q.keywords || [],
          options: q.type === 'mcq' ? q.options.map(function (o, i) { return { text: o, correct: i === q.correct }; }) : null
        };
      }),
      answers: {},
      flags: [],
      index: 0,
      startedAt: Date.now(),
      deadline: setup.timer ? Date.now() + pool.length * 90 * 1000 : null,
      submitted: false
    };

    if (state.draft && state.draft.lessonId === lesson.id) {
      // ادامهٔ پاسخ‌های ذخیره‌شده
      state.exam.answers = state.draft.answers || {};
      state.exam.flags = state.draft.flags || [];
      state.exam.index = state.draft.index || 0;
      state.exam.startedAt = state.draft.startedAt || Date.now();
    }

    window.location.hash = '#/take';
  }

  function resumeExam() {
    const d = state.draft;
    if (!d) { toast('آزمون ذخیره‌شده‌ای وجود ندارد.'); return; }
    const lesson = lessonById(d.lessonId);
    if (!lesson) { toast('درس این آزمون پیدا نشد.'); return; }
    state.exam = {
      lessonId: lesson.id,
      lessonTitle: lesson.title,
      type: d.type,
      typeLabel: d.typeLabel,
      items: d.items,
      answers: d.answers || {},
      flags: d.flags || [],
      index: d.index || 0,
      startedAt: d.startedAt || Date.now(),
      deadline: d.deadline || null,
      submitted: false
    };
    window.location.hash = '#/take';
  }

  function saveDraft() {
    if (!state.exam || state.exam.submitted) return;
    state.draft = {
      lessonId: state.exam.lessonId,
      type: state.exam.type,
      typeLabel: state.exam.typeLabel,
      items: state.exam.items,
      answers: state.exam.answers,
      flags: state.exam.flags,
      index: state.exam.index,
      startedAt: state.exam.startedAt,
      deadline: state.exam.deadline
    };
    store.set('draft', state.draft);
    const el = $('#saveState');
    if (el) {
      el.textContent = 'پاسخ‌ها ذخیره شد · ' + faTime(new Date().toISOString());
    }
  }

  let examTimer = null;

  function renderExamShell() {
    const exam = state.exam;
    if (!exam) return;

    const stale = $('#examShell');
    if (stale && stale.parentNode) stale.parentNode.removeChild(stale);

    const shell = document.createElement('div');
    shell.className = 'exam-shell active';
    shell.id = 'examShell';
    shell.innerHTML =
      '<div class="exam-topbar"><div class="container exam-topbar-inner">' +
        '<div class="timer"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="8.2"/><path d="M12 7.4V12l3 2"/></svg><span id="timerText" class="num">۰۰:۰۰</span></div>' +
        '<div class="exam-progress-text">آزمون <strong>' + esc(exam.lessonTitle) + '</strong> · ' + esc(exam.typeLabel) + ' · <span class="num">' + toFa(exam.items.length) + '</span> سؤال</div>' +
        '<div style="margin-inline-start:auto;display:flex;gap:.55rem;flex-wrap:wrap">' +
          '<button class="btn btn-ghost btn-sm" data-exam="flag">علامت‌گذاری سؤال</button>' +
          '<button class="btn btn-ghost btn-sm" data-exam="exit">خروج از آزمون</button>' +
          '<button class="btn btn-primary btn-sm" data-exam="submit">پایان آزمون</button>' +
        '</div>' +
      '</div></div>' +
      '<div class="container">' +
        '<div class="qnav" id="qnav"></div>' +
        '<div id="examBody"></div>' +
        '<div class="exam-foot">' +
          '<button class="btn btn-ghost" data-exam="prev">سؤال قبلی</button>' +
          '<span class="mini-note" id="saveState">پاسخ‌ها به‌صورت خودکار ذخیره می‌شوند</span>' +
          '<button class="btn btn-primary" data-exam="next">سؤال بعدی</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(shell);
    document.body.style.overflow = 'hidden';

    shell.addEventListener('click', function (e) {
      const target = e.target.closest('[data-exam]');
      const navBtn = e.target.closest('[data-goto]');
      if (navBtn) {
        exam.index = Number(navBtn.getAttribute('data-goto'));
        paintExam();
        saveDraft();
        return;
      }
      if (!target) return;
      const action = target.getAttribute('data-exam');
      if (action === 'next') { exam.index = Math.min(exam.items.length - 1, exam.index + 1); paintExam(); saveDraft(); }
      if (action === 'prev') { exam.index = Math.max(0, exam.index - 1); paintExam(); saveDraft(); }
      if (action === 'flag') { toggleFlag(exam.items[exam.index].id); paintExam(); saveDraft(); }
      if (action === 'submit') { trySubmit(); }
      if (action === 'exit') {
        if (confirmExitExam()) { teardownExam(false); window.location.hash = '#/exam/' + exam.lessonId; }
      }
    });

    shell.addEventListener('change', function (e) {
      const opt = e.target.closest('[data-option]');
      if (opt) {
        exam.answers[exam.items[exam.index].id] = Number(opt.getAttribute('data-option'));
        paintExam();
        saveDraft();
      }
    });

    shell.addEventListener('input', function (e) {
      if (e.target.matches('textarea[data-essay]')) {
        exam.answers[exam.items[exam.index].id] = e.target.value;
        const counter = $('#charCount');
        if (counter) counter.textContent = toFa(e.target.value.trim().length) + ' نویسه';
        saveDraft();
      }
    });

    paintExam();
    clearInterval(examTimer);
    examTimer = setInterval(tickExam, 1000);
    tickExam();
  }

  function toggleFlag(qid) {
    const exam = state.exam;
    const i = exam.flags.indexOf(qid);
    if (i === -1) exam.flags.push(qid); else exam.flags.splice(i, 1);
  }

  function tickExam() {
    const exam = state.exam;
    if (!exam) return;
    const el = $('#timerText');
    const used = Math.round((Date.now() - exam.startedAt) / 1000);
    if (exam.deadline) {
      const left = Math.max(0, Math.round((exam.deadline - Date.now()) / 1000));
      if (el) el.textContent = formatClock(left);
      if (left <= 0) {
        toast('زمان آزمون به پایان رسید.');
        trySubmit(true);
      }
    } else if (el) {
      el.textContent = formatClock(used);
    }
  }

  function formatClock(seconds) {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return toFa((m < 10 ? '0' + m : m) + ':' + (s < 10 ? '0' + s : s));
  }

  function paintExam() {
    const exam = state.exam;
    if (!exam) return;
    const item = exam.items[exam.index];
    const nav = $('#qnav');
    if (nav) {
      nav.innerHTML = exam.items.map(function (q, i) {
        const answered = exam.answers[q.id] !== undefined && String(exam.answers[q.id]).trim() !== '';
        const flagged = exam.flags.indexOf(q.id) !== -1;
        return '<button class="qnav-btn num ' + (answered ? 'answered ' : '') + (flagged ? 'flagged ' : '') + (i === exam.index ? 'current' : '') + '" data-goto="' + i + '">' + toFa(i + 1) + '</button>';
      }).join('');
    }

    const body = $('#examBody');
    if (!body) return;

    const letters = ['الف', 'ب', 'ج', 'د'];
    const optionsHtml = item.type === 'mcq'
      ? '<div class="options">' + item.options.map(function (o, i) {
          const selected = exam.answers[item.id] === i;
          return '<button class="option ' + (selected ? 'selected' : '') + '" data-option="' + i + '">' +
            '<span class="key">' + letters[i] + '</span><span>' + esc(o.text) + '</span></button>';
        }).join('') + '</div>'
      : '<textarea class="answer-input" data-essay placeholder="پاسخ خود را اینجا بنویسید…">' + esc(exam.answers[item.id] || '') + '</textarea>' +
        '<div class="char-count"><span id="charCount" class="num">' + toFa(String(exam.answers[item.id] || '').trim().length) + ' نویسه</span><span>تا پایان آزمون قابل ویرایش است</span></div>';

    body.innerHTML =
      '<article class="question-card">' +
        '<span class="question-type">' +
          (item.type === 'mcq'
            ? '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="8.2"/><path d="M8.4 12.2l2.6 2.6 4.6-5"/></svg>چهارگزینه‌ای'
            : '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M5 6.5h14M5 12h14M5 17.5h9"/></svg>تشریحی') +
        '</span>' +
        '<h2 class="question-text"><span class="num" style="color:var(--gold)">سؤال ' + toFa(exam.index + 1) + ':</span> ' + esc(item.text) + '</h2>' +
        optionsHtml +
      '</article>';

    const nextBtn = $('[data-exam="next"]');
    const prevBtn = $('[data-exam="prev"]');
    if (nextBtn) nextBtn.textContent = exam.index === exam.items.length - 1 ? 'رسیدن به پایان فهرست' : 'سؤال بعدی';
    if (prevBtn) prevBtn.disabled = exam.index === 0;

    const flagBtn = $('[data-exam="flag"]');
    if (flagBtn) {
      const on = exam.flags.indexOf(item.id) !== -1;
      flagBtn.textContent = on ? 'برداشتن علامت' : 'علامت‌گذاری سؤال';
      flagBtn.classList.toggle('btn-soft', on);
    }
  }

  function confirmExitExam() {
    const exam = state.exam;
    if (!exam || exam.submitted) return true;
    return window.confirm('آزمون شما هنوز کامل نشده است. پاسخ‌های شما ذخیره می‌شود، اما آیا مطمئن هستید که می‌خواهید خارج شوید؟');
  }

  function teardownExam(keepDraft) {
    clearInterval(examTimer);
    examTimer = null;
    const shell = $('#examShell');
    if (shell && shell.parentNode) shell.parentNode.removeChild(shell);
    document.body.style.overflow = '';
    if (!keepDraft) {
      store.remove('draft');
      state.draft = null;
    }
    state.exam = null;
  }

  function trySubmit(auto) {
    const exam = state.exam;
    if (!exam || exam.submitted) return;

    const unanswered = exam.items.filter(function (q) {
      const a = exam.answers[q.id];
      return a === undefined || String(a).trim() === '';
    }).length;

    if (!auto && unanswered > 0) {
      const ok = window.confirm(toFa(unanswered) + ' سؤال بدون پاسخ مانده است. آزمون ثبت شود؟');
      if (!ok) return;
    }

    exam.submitted = true;
    const result = gradeExam(exam);
    state.history.push(result);
    persistProgress();
    store.remove('draft');
    state.draft = null;
    clearInterval(examTimer);
    examTimer = null;
    const shell = $('#examShell');
    if (shell && shell.parentNode) shell.parentNode.removeChild(shell);
    document.body.style.overflow = '';
    state.exam = null;
    store.set('lastResultId', result.id);
    window.location.hash = '#/result';
    toast('آزمون ثبت شد. کارنامهٔ شما آماده است.');
  }

  function gradeExam(exam) {
    const items = exam.items.map(function (q) {
      const raw = exam.answers[q.id];
      if (q.type === 'mcq') {
        const selected = typeof raw === 'number' ? raw : null;
        const correctIndex = q.options.findIndex(function (o) { return o.correct; });
        return {
          id: q.id,
          type: 'mcq',
          text: q.text,
          selected: selected,
          selectedText: selected != null ? q.options[selected].text : null,
          correctIndex: correctIndex,
          correctText: q.options[correctIndex].text,
          answer: q.answer,
          status: selected == null ? 'blank' : (selected === correctIndex ? 'correct' : 'wrong'),
          match: selected == null ? 0 : (selected === correctIndex ? 100 : 0),
          keywords: q.keywords
        };
      }
      const graded = gradeEssay(raw, q.answer, q.keywords);
      return {
        id: q.id,
        type: 'essay',
        text: q.text,
        studentAnswer: String(raw || '').trim(),
        answer: q.answer,
        status: graded.status,
        match: graded.match,
        keywords: q.keywords
      };
    });

    const correct = items.filter(function (i) { return i.status === 'correct'; }).length;
    const wrong = items.filter(function (i) { return i.status === 'wrong'; }).length;
    const blank = items.filter(function (i) { return i.status === 'blank'; }).length;
    const review = items.filter(function (i) { return i.status === 'review'; }).length;
    const total = items.length;

    const score = total ? (correct / total) * 20 : 0;
    const scorePotential = total ? ((correct + review) / total) * 20 : 0;

    return {
      id: 'R' + Date.now(),
      lessonId: exam.lessonId,
      lessonTitle: exam.lessonTitle,
      type: exam.type,
      typeLabel: exam.typeLabel,
      date: new Date().toISOString(),
      duration: Math.round((Date.now() - exam.startedAt) / 1000),
      total: total,
      correct: correct,
      wrong: wrong,
      blank: blank,
      review: review,
      score: Number(score.toFixed(1)),
      scorePotential: Number(scorePotential.toFixed(1)),
      percent: Math.round((correct / total) * 100),
      items: items
    };
  }

  /* ---------- صفحهٔ نتیجه ---------- */
  function findResult(id) {
    return state.history.filter(function (r) { return r.id === id; })[0] || null;
  }

  function viewResult() {
    const params = currentRoute().split('?')[1];
    let id = null;
    if (params) {
      params.split('&').forEach(function (p) {
        const kv = p.split('=');
        if (kv[0] === 'id') id = decodeURIComponent(kv[1]);
      });
    }
    const result = id ? findResult(id) : lastResult();

    if (!result) {
      return {
        html: '<section class="section"><div class="container">' +
          '<div class="breadcrumb"><a href="#/">خانه</a><span class="sep">/</span><span>کارنامه</span></div>' +
          '<div class="empty-state"><h3>کارنامه‌ای برای نمایش وجود ندارد</h3>' +
          '<p>هنوز هیچ آزمونی برگزار نکرده‌اید. از بخش آزمون‌ها، نخستین آزمون خود را بسازید.</p>' +
          '<a class="btn btn-primary btn-sm" href="#/exams">ساخت آزمون</a></div></div></section>'
      };
    }

    const circ = 2 * Math.PI * 108;
    const filled = (result.score / 20) * circ;

    const filter = state.reviewFilter;
    const items = result.items.filter(function (it) {
      if (filter === 'all') return true;
      return it.status === filter;
    });

    const statusMeta = {
      correct: { cls: 'correct', label: 'پاسخ صحیح', badge: 'badge-correct' },
      wrong: { cls: 'wrong', label: 'پاسخ نادرست', badge: 'badge-wrong' },
      review: { cls: 'review', label: 'نیازمند بررسی دستی', badge: 'badge-review' },
      blank: { cls: 'blank', label: 'بدون پاسخ', badge: 'badge-blank' }
    };

    const reviewHtml = items.map(function (it, i) {
      const meta = statusMeta[it.status];
      const studentHtml = it.type === 'mcq'
        ? (it.selectedText ? esc(it.selectedText) : 'بدون پاسخ')
        : (it.studentAnswer ? esc(it.studentAnswer) : 'بدون پاسخ');
      return '<article class="review-item ' + meta.cls + '">' +
        '<div class="review-head">' +
          '<div class="review-q"><span class="num" style="color:var(--gold)">سؤال ' + toFa(result.items.indexOf(it) + 1) + ':</span> ' + esc(it.text) + '</div>' +
          '<span class="badge ' + meta.badge + '">' + meta.label + '</span>' +
        '</div>' +
        '<div class="review-body">' +
          '<div class="review-line rl-student"><span class="label">پاسخ ثبت‌شدهٔ شما</span>' + studentHtml +
            (it.type === 'essay' && it.status !== 'blank' ? '<div class="match-bar"><i style="width:' + it.match + '%"></i></div><div class="mini-note">میزان تطابق با پاسخ مرجع: ' + toFa(it.match) + '٪</div>' : '') +
          '</div>' +
          (it.type === 'mcq'
            ? '<div class="review-line rl-correct"><span class="label">گزینهٔ صحیح</span>' + esc(it.correctText) + '</div>'
            : '') +
          '<div class="review-line rl-book"><span class="label">پاسخ مرجع کتاب</span><span class="serif">' + esc(it.answer) + '</span></div>' +
          (it.status === 'review'
            ? '<div class="mini-note">این پاسخ به‌طور خودکار قابل تشخیص نبود و در نمرهٔ قطعی محاسبه نشده است؛ پس از بررسی معلم قابل ارزیابی است.</div>'
            : '') +
        '</div>' +
        '</article>';
    }).join('') || '<div class="empty-state"><h3>سؤالی با این فیلتر وجود ندارد</h3></div>';

    const html = '' +
      '<section class="section" style="padding-top:2.25rem">' +
        '<div class="container">' +
          '<div class="breadcrumb"><a href="#/">خانه</a><span class="sep">/</span><span>کارنامهٔ آزمون</span><span class="sep">/</span><span>' + esc(result.lessonTitle) + '</span></div>' +

          '<div class="result-hero">' +
            '<div class="dial-wrap">' +
              '<svg width="240" height="240" viewBox="0 0 240 240" role="img" aria-label="نمودار نمره">' +
                '<circle cx="120" cy="120" r="108" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="14"/>' +
                '<circle id="dialArc" cx="120" cy="120" r="108" fill="none" stroke="#C08A2E" stroke-width="14" stroke-linecap="round" ' +
                  'stroke-dasharray="' + circ.toFixed(1) + '" stroke-dashoffset="' + circ.toFixed(1) + '" ' +
                  'transform="rotate(-90 120 120)" style="transition:stroke-dashoffset 1.35s cubic-bezier(.22,1,.36,1)"/>' +
              '</svg>' +
              '<div class="dial-value"><span class="big num" id="dialNumber">' + toFa(result.score.toFixed(1)) + '</span><span class="of">نمره از ۲۰</span></div>' +
            '</div>' +

            '<div class="result-info">' +
              '<p class="eyebrow" style="color:var(--gold)">کارنامهٔ آزمون · ' + faDate(result.date) + '</p>' +
              '<h1>' + esc(result.lessonTitle) + '</h1>' +
              '<p>آزمون ' + esc(result.typeLabel) + ' · ' + toFa(result.total) + ' سؤال · ' + faDuration(result.duration) + ' زمان صرف‌شده' +
                (result.review ? ' · ' + toFa(result.review) + ' سؤال در انتظار بررسی دستی' : '') + '</p>' +

              '<div class="result-stats">' +
                '<div class="result-stat"><span class="v num">' + toFa(result.correct) + '</span><span class="l">پاسخ صحیح</span></div>' +
                '<div class="result-stat"><span class="v num">' + toFa(result.wrong) + '</span><span class="l">پاسخ نادرست</span></div>' +
                '<div class="result-stat"><span class="v num">' + toFa(result.blank) + '</span><span class="l">بدون پاسخ</span></div>' +
                '<div class="result-stat"><span class="v num">' + toFa(result.percent) + '٪</span><span class="l">درصد موفقیت</span></div>' +
              '</div>' +

              (result.review
                ? '<div class="card" style="background:rgba(255,255,255,.1);border-color:rgba(255,255,255,.2);margin-bottom:1.15rem">' +
                  '<strong>بازهٔ نمرهٔ نهایی: ' + toFa(result.score.toFixed(1)) + ' تا ' + toFa(result.scorePotential.toFixed(1)) + ' از ۲۰</strong>' +
                  '<div class="mini-note" style="color:rgba(255,255,255,.82)">' + toFa(result.review) + ' پاسخ تشریحی نیازمند بررسی دستی است و تا پیش از تأیید معلم در نمرهٔ قطعی لحاظ نشده است.</div>' +
                  '</div>'
                : '') +

              '<div class="hero-actions">' +
                '<a class="btn btn-gold" href="#/exam/' + result.lessonId + '">آزمون مجدد</a>' +
                '<a class="btn btn-ghost" href="#/lesson/' + result.lessonId + '">بازگشت به درس</a>' +
                '<button class="btn btn-ghost" data-action="print-result">چاپ کارنامه</button>' +
              '</div>' +
            '</div>' +
          '</div>' +

          '<div class="toolbar" style="margin-top:2.25rem">' +
            '<div class="filter-bar" style="margin:0">' +
              ['all', 'correct', 'wrong', 'review', 'blank'].map(function (key) {
                const labels = { all: 'همهٔ سؤال‌ها', correct: 'پاسخ‌های صحیح', wrong: 'پاسخ‌های اشتباه', review: 'نیازمند بررسی', blank: 'بدون پاسخ' };
                return '<button class="toggle-btn ' + (filter === key ? 'on' : '') + '" data-action="review-filter" data-filter="' + key + '">' + labels[key] + '</button>';
              }).join('') +
            '</div>' +
          '</div>' +

          '<div class="review-list">' + reviewHtml + '</div>' +

          '<div class="card" style="margin-top:2.15rem">' +
            '<h3 class="card-title">مرور و تکرار</h3>' +
            '<p class="card-note">برای یادگیری بهتر، پاسخ‌های نادرست را در کتاب مرور کنید و سپس دوباره آزمون بدهید.</p>' +
            '<div style="display:flex;gap:.65rem;flex-wrap:wrap;margin-top:1.15rem">' +
              '<a class="btn btn-primary btn-sm" href="#/exam/' + result.lessonId + '">تکرار آزمون</a>' +
              '<a class="btn btn-ghost btn-sm" href="#/lesson/' + result.lessonId + '">مطالعهٔ دوبارهٔ درس</a>' +
              '<a class="btn btn-ghost btn-sm" href="#/history">تاریخچهٔ آزمون‌ها</a>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</section>';

    return {
      html: html,
      after: function () {
        const arc = $('#dialArc');
        if (arc) {
          requestAnimationFrame(function () {
            requestAnimationFrame(function () {
              arc.setAttribute('stroke-dashoffset', String(circ - filled));
            });
          });
        }
      }
    };
  }

  function viewHistory() {
    const list = state.history;
    const best = bestScore();
    const last = lastResult();
    const avg = list.length
      ? list.reduce(function (s, r) { return s + r.score; }, 0) / list.length
      : 0;

    return {
      html: '' +
        '<section class="section" style="padding-top:3rem">' +
          '<div class="container">' +
            '<div class="breadcrumb"><a href="#/">خانه</a><span class="sep">/</span><span>کارنامه و تاریخچه</span></div>' +
            '<div class="section-head">' +
              '<div><p class="eyebrow">تاریخچهٔ آزمون‌ها</p><h2>همهٔ تلاش‌های شما در یک نگاه</h2></div>' +
              '<p class="section-note">هر آزمون با تاریخ، نوع، نمره و درصد موفقیت ذخیره می‌شود و هر زمان قابل مرور است.</p>' +
            '</div>' +

            '<div class="stat-strip" style="margin-top:0;margin-bottom:2.15rem">' +
              '<div class="stat"><span class="stat-label">تعداد آزمون‌ها</span><div class="stat-value num">' + toFa(list.length) + '</div></div>' +
              '<div class="stat"><span class="stat-label">بهترین نمره</span><div class="stat-value num">' + (best != null ? toFa(best.toFixed(1)) : '—') + '<span class="unit">از ۲۰</span></div></div>' +
              '<div class="stat"><span class="stat-label">میانگین نمرات</span><div class="stat-value num">' + (list.length ? toFa(avg.toFixed(1)) : '—') + '<span class="unit">از ۲۰</span></div></div>' +
              '<div class="stat"><span class="stat-label">آخرین نمره</span><div class="stat-value num">' + (last ? toFa(last.score.toFixed(1)) : '—') + '<span class="unit">از ۲۰</span></div><div class="stat-hint">' + (last ? faDate(last.date) : '—') + '</div></div>' +
            '</div>' +

            '<div class="card" style="margin-bottom:1.65rem"><h3 class="card-title">نمودار پیشرفت</h3><p class="card-note">آخرین آزمون‌ها</p>' + chartBlock(list) + '</div>' +

            historyTable(list) +

            (list.length ? '<div style="margin-top:1.35rem;display:flex;gap:.65rem;flex-wrap:wrap">' +
              '<button class="btn btn-ghost btn-sm" data-action="clear-history">پاک‌کردن تاریخچهٔ آزمون‌ها</button>' +
              '<button class="btn btn-soft btn-sm" data-action="export-data">دریافت خروجی JSON کارنامه</button>' +
              '</div>' : '') +
          '</div>' +
        '</section>'
    };
  }

  function viewAbout() {
    return {
      html: '' +
        '<section class="section" style="padding-top:3rem">' +
          '<div class="container">' +
            '<div class="breadcrumb"><a href="#/">خانه</a><span class="sep">/</span><span>دربارهٔ کتاب</span></div>' +
            '<div class="section-head">' +
              '<div><p class="eyebrow">دربارهٔ کتاب</p><h2>از من تا خدا — تربیت دینی پایهٔ هشتم</h2></div>' +
              '<p class="section-note">' + esc(BOOK.publisher) + ' · ' + esc(BOOK.code) + '</p>' +
            '</div>' +

            '<div class="about-grid">' +
              '<div class="content-block"><h3>معرفی کتاب</h3><p class="serif">' + esc(BOOK.intro) + '</p></div>' +
              '<div class="quote-box">' +
                '<p class="serif">مؤمن را این‌گونه می‌بینی که کسالت از او دور شده و نشاطش همیشگی است.</p>' +
                '<span class="who">امیرالمؤمنین علی (ع) — درس یکم: راز شادابی</span>' +
              '</div>' +
              '<div class="quote-box">' +
                '<p class="serif">نَحْنُ نَقُصُّ عَلَيْكَ نَبَأَهُم بِالْحَقِّ إِنَّهُمْ فِتْيَةٌ آمَنُوا بِرَبِّهِمْ — ما سرگذشت آنان را به حق برای تو بازگو می‌کنیم؛ آن‌ها جوانانی بودند که به پروردگارشان ایمان آوردند.</p>' +
                '<span class="who">سورهٔ کهف — درس دوم: یک خواب راحت</span>' +
              '</div>' +
              '<div class="content-block"><h3>ساختار سامانه</h3>' +
                '<ul class="objectives">' +
                  '<li>مطالعهٔ ساختاریافتهٔ چهار درس نخست با پاسخ‌های مرجع کتاب.</li>' +
                  '<li>آزمون چهارگزینه‌ای، تشریحی و ترکیبی با تعداد سؤال دلخواه.</li>' +
                  '<li>تصحیح هوشمند پاسخ‌های تشریحی بر پایهٔ کلیدواژه‌ها و پوشش واژگانی.</li>' +
                  '<li>کارنامه، نمره از ۲۰، نمودار پیشرفت و تاریخچهٔ آزمون‌ها.</li>' +
                  '<li>ذخیرهٔ خودکار پیشرفت مطالعه و پاسخ‌های آزمون در حافظهٔ مرورگر.</li>' +
                '</ul>' +
              '</div>' +
            '</div>' +

            '<div class="card" style="margin-top:1.65rem">' +
              '<h3 class="card-title">فهرست درس‌های موجود</h3>' +
              '<div class="summary-list" style="margin-top:1.15rem">' +
                LESSONS.map(function (l) {
                  return '<div class="summary-row"><span>درس ' + l.number + ' — ' + esc(l.title) + '</span><strong class="num">' + toFa(l.questions.length) + ' سؤال · ' + esc(l.pages) + '</strong></div>';
                }).join('') +
                '<div class="summary-row"><span>مجموع سؤال‌ها</span><strong class="num">' + toFa(TOTAL_QUESTIONS) + ' سؤال</strong></div>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</section>'
    };
  }

  function viewNotFound(message) {
    return {
      html: '<section class="section"><div class="container"><div class="empty-state">' +
        '<h3>' + esc(message) + '</h3><p>از فهرست درس‌ها می‌توانید مسیر درست را انتخاب کنید.</p>' +
        '<a class="btn btn-primary btn-sm" href="#/lessons">فهرست درس‌ها</a></div></div></section>'
    };
  }

  /* ---------------------------------------------------------
     ۷. رویدادهای سراسری
     --------------------------------------------------------- */
  function closeMenu() {
    const nav = $('#mainNav');
    const btn = $('#menuToggle');
    if (nav) nav.classList.remove('open');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  document.addEventListener('click', function (e) {
    const actionEl = e.target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.getAttribute('data-action');

    /* تنظیمات آزمون */
    if (action === 'count-up' && activeSetup) {
      activeSetup.cfg.count = clamp(activeSetup.cfg.count + 1, 1, activeSetup.max);
      activeSetup.sync();
      return;
    }
    if (action === 'count-down' && activeSetup) {
      activeSetup.cfg.count = clamp(activeSetup.cfg.count - 1, 1, activeSetup.max);
      activeSetup.sync();
      return;
    }
    if (action === 'start-exam' && activeSetup) {
      activeSetup.cfg.shuffle = $('#shuffleCheck').checked;
      activeSetup.cfg.timer = $('#timerCheck').checked;
      const targetLesson = lessonById(activeSetup.cfg.lessonId);
      if (targetLesson) startExam(targetLesson, activeSetup.cfg);
      return;
    }
    if (action === 'resume-exam') { resumeExam(); return; }
    if (action === 'discard-draft') {
      store.remove('draft');
      state.draft = null;
      router();
      toast('آزمون قبلی حذف شد. اکنون می‌توانید آزمون تازه‌ای بسازید.');
      return;
    }

    if (action === 'toggle-qa') {
      const item = actionEl.closest('.qa-item');
      const body = $('.qa-body', item);
      const isOpen = item.classList.contains('open');
      if (isOpen) {
        item.classList.remove('open');
        actionEl.setAttribute('aria-expanded', 'false');
        body.style.maxHeight = '0px';
      } else {
        item.classList.add('open');
        actionEl.setAttribute('aria-expanded', 'true');
        body.style.maxHeight = body.scrollHeight + 'px';
        const qid = item.getAttribute('data-qid');
        const lesson = lessonById(state.lastLesson);
        if (lesson && qid) {
          markRead(lesson.id, qid);
          const railBtn = $('.rail-item[data-qid="' + qid + '"]');
          if (railBtn) railBtn.classList.add('read');
        }
      }
      return;
    }

    if (action === 'toggle-mark') {
      e.stopPropagation();
      const qid = actionEl.getAttribute('data-qid');
      const i = state.marks.indexOf(qid);
      if (i === -1) { state.marks.push(qid); toast('سؤال به‌عنوان مهم نشانه‌گذاری شد.'); }
      else { state.marks.splice(i, 1); toast('نشانه‌گذاری برداشته شد.'); }
      persistProgress();
      const item = actionEl.closest('.qa-item');
      if (item) item.classList.toggle('marked', i === -1);
      actionEl.classList.toggle('on', i === -1);
      return;
    }

    if (action === 'toggle-only-marked') {
      state.onlyMarked = !state.onlyMarked;
      router();
      return;
    }

    if (action === 'expand-all') {
      const items = $$('.qa-item');
      const anyClosed = items.some(function (it) { return !it.classList.contains('open'); });
      items.forEach(function (it) {
        const head = $('.qa-head', it);
        const body = $('.qa-body', it);
        if (anyClosed) {
          it.classList.add('open');
          head.setAttribute('aria-expanded', 'true');
          body.style.maxHeight = body.scrollHeight + 'px';
        } else {
          it.classList.remove('open');
          head.setAttribute('aria-expanded', 'false');
          body.style.maxHeight = '0px';
        }
      });
      actionEl.textContent = anyClosed ? 'بستن همهٔ پاسخ‌ها' : 'باز کردن همهٔ پاسخ‌ها';
      return;
    }

    if (action === 'goto-qa') {
      const qid = actionEl.getAttribute('data-qid');
      const target = $('#qa-' + qid);
      if (target) {
        const head = $('.qa-head', target);
        const body = $('.qa-body', target);
        if (!target.classList.contains('open')) {
          target.classList.add('open');
          head.setAttribute('aria-expanded', 'true');
          body.style.maxHeight = body.scrollHeight + 'px';
          markRead(state.lastLesson, qid);
        }
        $$('.rail-item').forEach(function (b) { b.classList.remove('current'); });
        actionEl.classList.add('current');
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }

    if (action === 'jump-study') {
      const toolbar = $('#studyToolbar');
      if (toolbar) toolbar.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    if (action === 'review-filter') {
      state.reviewFilter = actionEl.getAttribute('data-filter');
      router();
      return;
    }

    if (action === 'print-result') { window.print(); return; }

    if (action === 'view-result') {
      window.location.hash = '#/result?id=' + encodeURIComponent(actionEl.getAttribute('data-id'));
      return;
    }

    if (action === 'clear-history') {
      if (window.confirm('همهٔ تاریخچهٔ آزمون‌ها پاک شود؟ این عمل قابل بازگشت نیست.')) {
        state.history = [];
        persistProgress();
        router();
        toast('تاریخچهٔ آزمون‌ها پاک شد.');
      }
      return;
    }

    if (action === 'reset-progress') {
      if (window.confirm('همهٔ پیشرفت مطالعه، نشانه‌ها و کارنامه‌ها پاک شود؟')) {
        state.read = {}; state.marks = []; state.history = []; state.lastLesson = null; state.draft = null;
        ['read', 'marks', 'history', 'lastLesson', 'draft', 'lastResultId'].forEach(store.remove);
        persistProgress();
        router();
        toast('اطلاعات ذخیره‌شده پاک شد.');
      }
      return;
    }

    if (action === 'export-data') {
      try {
        const payload = JSON.stringify({
          book: BOOK.title,
          exportedAt: new Date().toISOString(),
          progress: state.read,
          marks: state.marks,
          history: state.history
        }, null, 2);
        const blob = new Blob([payload], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'az-man-ta-khoda-report.json';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
        toast('فایل کارنامه دریافت شد.');
      } catch (err) {
        toast('دریافت خروجی ممکن نشد.');
      }
      return;
    }
  });

  // منوی موبایل
  const menuToggle = $('#menuToggle');
  if (menuToggle) {
    menuToggle.addEventListener('click', function () {
      const nav = $('#mainNav');
      const open = nav.classList.toggle('open');
      menuToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }

  // حالت تاریک / روشن
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    state.theme = theme;
    store.set('theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0B1424' : '#0E1B33');
  }
  const themeToggle = $('#themeToggle');
  if (themeToggle) {
    themeToggle.addEventListener('click', function () {
      applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    });
  }
  applyTheme(state.theme);

  // هشدار خروج در میانهٔ آزمون
  window.addEventListener('beforeunload', function (e) {
    if (state.exam && !state.exam.submitted) {
      saveDraft();
      e.preventDefault();
      e.returnValue = '';
      return '';
    }
    return undefined;
  });

  // انیمیشن ورود بخش‌ها
  let observer = null;
  function observeReveals() {
    const nodes = $$('.reveal');
    if (!('IntersectionObserver' in window)) {
      nodes.forEach(function (n) { n.classList.add('in'); });
      return;
    }
    if (observer) observer.disconnect();
    observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('in');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
    nodes.forEach(function (n, i) {
      n.style.transitionDelay = Math.min(i * 45, 320) + 'ms';
      observer.observe(n);
    });
  }

  window.addEventListener('hashchange', router);
  window.addEventListener('error', function (e) {
    console.error('خطای برنامه:', e.message);
  });

  // شروع
  if (!window.location.hash) window.location.hash = '#/';
  router();
})();
