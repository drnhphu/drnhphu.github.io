/*
 * Class Tool web dashboard (drnhphu.github.io/class-tool.html).
 * Reads data from the Class Tool Apps Script web app (Api.gs) with the dashboard password.
 * Screens: overview, one class (panels the lecturer picks), one survey (statistics), settings.
 * Presentation mode hides the sidebar and controls for the projector.
 */
(function () {
    'use strict';

    var TY = { CHOICE: 'Chọn một', MULTI: 'Chọn nhiều', SCALE: 'Thang điểm', GRID: 'Lưới thang điểm',
               TEXT: 'Văn bản', PARA: 'Đoạn văn', NUMBER: 'Số', SECTION: 'Tiêu đề phần' };
    var SITE_FORM = 'https://drnhphu.github.io/class-tool/';
    var EXEC_RE = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;
    var PROFILE_FIELDS = [
        { key: 'func', vi: 'Chức năng chuyên môn' }, { key: 'ind', vi: 'Ngành của công ty' },
        { key: 'level', vi: 'Cấp bậc' }, { key: 'age', vi: 'Nhóm tuổi' }, { key: 'edu', vi: 'Trình độ học vấn' }
    ];
    var PANELS = [
        { key: 'profile', label: 'Cơ cấu lớp', icon: 'fa-chart-simple' },
        { key: 'groups', label: 'Nhóm đã chia', icon: 'fa-people-group' },
        { key: 'surveys', label: 'Khảo sát của lớp', icon: 'fa-clipboard-list' },
        { key: 'qr', label: 'Mã QR', icon: 'fa-qrcode' }
    ];
    var DEFAULT_PANELS = { profile: true, groups: true, surveys: true, qr: false };

    var A = {
        pw: '', exec: '', onLock: null, onPassword: null, root: null, ks: null, draft: null, picked: null,
        ov: null, cur: null, data: null, timer: null, auto: false, busy: false,
        opts: { view: 'chart', unit: 'pct', order: 'opt', xtMode: 'n' },
        flt: { fi: '', fv: '' }, xt: { r: '', c: '' }
    };

    // ---------------------------------------------------------------- helpers
    function el(tag, attrs, text) {
        var e = document.createElement(tag);
        if (attrs) Object.keys(attrs).forEach(function (k) {
            if (k === 'class') e.className = attrs[k];
            else if (k === 'style') e.style.cssText = attrs[k];
            else if (k === 'html') e.innerHTML = attrs[k];
            else e.setAttribute(k, attrs[k]);
        });
        if (text !== undefined && text !== null) e.textContent = text;
        return e;
    }
    function icon(name) { return el('i', { class: 'fa-solid ' + name, 'aria-hidden': 'true' }); }
    function btn(label, cls, ic, onClick) {
        var b = el('button', { type: 'button', class: 'ct-btn' + (cls ? ' ' + cls : '') });
        if (ic) b.appendChild(icon(ic));
        if (label) b.appendChild(document.createTextNode(label));
        if (onClick) b.addEventListener('click', onClick);
        return b;
    }
    function fmt(n, d) { return Number(n).toLocaleString('vi-VN', { maximumFractionDigits: d === undefined ? 1 : d, minimumFractionDigits: 0 }); }
    function pct(a, b) { return b ? a / b * 100 : 0; }
    function norm(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/\s+/g, ' ').trim(); }
    function isOther(label) { return norm(label).indexOf('khac') === 0; }
    function shortLabel(v) { return String(v).split(' / ')[0]; }
    function round1(v) { return Math.round(v * 10) / 10; }
    function store(key, val) { try { if (val === undefined) return JSON.parse(localStorage.getItem(key) || 'null'); localStorage.setItem(key, JSON.stringify(val)); } catch (e) { return null; } }
    function formBase(baseUrl) { return baseUrl || SITE_FORM; }
    function surveyLink(baseUrl, code) { var b = formBase(baseUrl); return b + (b.indexOf('?') >= 0 ? '&' : '?') + 'ks=' + code; }
    function qrDataUrl(text, cell) {
        var q = qrcode(0, 'M');
        q.addData(text, 'Byte');
        q.make();
        return q.createDataURL(cell || 8, (cell || 8) * 2);
    }
    function $(sel) { return A.root.querySelector(sel); }

    var tip = null;
    function hover(node, text) {
        node.addEventListener('mousemove', function (e) {
            tip.textContent = text; tip.hidden = false;
            tip.style.left = Math.min(e.clientX + 12, window.innerWidth - 330) + 'px'; tip.style.top = (e.clientY + 12) + 'px';
        });
        node.addEventListener('mouseleave', function () { tip.hidden = true; });
    }

    // ---------------------------------------------------------------- API
    function api(action, args) { return post(A.exec, A.pw, action, args); }
    function post(exec, pw, action, args) {
        if (!EXEC_RE.test(exec)) return Promise.reject(Object.assign(new Error('Chưa gắn link ứng dụng web.'), { code: 'NO_EXEC' }));
        return fetch(exec, {
            method: 'POST', redirect: 'follow',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ pw: pw, action: action, args: args || {} })
        }).then(function (r) {
            if (!r.ok) throw Object.assign(new Error('Máy chủ trả lỗi ' + r.status + '.'), { code: 'HTTP' });
            return r.json().catch(function () {
                throw Object.assign(new Error('Ứng dụng web trả về trang thay vì dữ liệu: bản triển khai chưa có tệp Api.gs.'), { code: 'NOT_API' });
            });
        }, function () {
            throw Object.assign(new Error('Không kết nối được tới Google Apps Script. Kiểm tra mạng, hoặc link /exec trong config.js.'), { code: 'NET' });
        }).then(function (j) {
            if (!j || !j.ok) throw Object.assign(new Error((j && j.error) || 'Có lỗi xảy ra.'), { code: (j && j.code) || 'ERROR' });
            return j.data;
        });
    }

    // ---------------------------------------------------------------- shell
    function buildShell() {
        var root = el('div', { class: 'ct', id: 'ct-app' });
        root.innerHTML =
            '<aside class="ct-side">' +
            '  <div class="ct-brand"><b>Class Tool</b><span id="ct-sheet">Đang kết nối…</span></div>' +
            '  <nav class="ct-nav" aria-label="Điều hướng">' +
            '    <button type="button" class="ct-item" data-go="#/"><i class="fa-solid fa-gauge" aria-hidden="true"></i><span class="ct-name">Tổng quan</span></button>' +
            '    <div class="ct-sec">Lớp học<button type="button" class="ct-add" id="ct-add-class" title="Thêm lớp" aria-label="Thêm lớp"><i class="fa-solid fa-plus" aria-hidden="true"></i></button></div><div id="ct-nav-classes"><div class="ct-empty-nav">Đang tải danh sách lớp…</div></div>' +
            '    <div class="ct-sec">Khảo sát<button type="button" class="ct-add" id="ct-add-survey" title="Tạo khảo sát" aria-label="Tạo khảo sát"><i class="fa-solid fa-plus" aria-hidden="true"></i></button></div><div id="ct-nav-surveys"><div class="ct-empty-nav">Đang tải danh sách khảo sát…</div></div>' +
            '    <div class="ct-sec">Hệ thống</div>' +
            '    <button type="button" class="ct-item" data-go="#/library"><i class="fa-solid fa-book-open" aria-hidden="true"></i><span class="ct-name">Thư viện câu hỏi</span></button>' +
            '    <button type="button" class="ct-item" data-go="#/settings"><i class="fa-solid fa-gear" aria-hidden="true"></i><span class="ct-name">Cài đặt và kết nối</span></button>' +
            '  </nav>' +
            '  <div class="ct-side-foot"><span id="ct-updated"></span><button type="button" id="ct-lock"><i class="fa-solid fa-lock" aria-hidden="true"></i> Khóa</button></div>' +
            '</aside>' +
            '<div class="ct-main">' +
            '  <header class="ct-top">' +
            '    <button type="button" class="ct-btn ct-menu" id="ct-menu" aria-label="Mở danh mục lớp và khảo sát"><i class="fa-solid fa-bars" aria-hidden="true"></i> Danh mục</button>' +
            '    <div style="min-width:0"><h1 id="ct-title">Tổng quan</h1><div class="ct-sub" id="ct-subtitle"></div></div>' +
            '    <div class="ct-actions">' +
            '      <button type="button" class="ct-btn ct-hide-present" id="ct-auto" title="Tự tải lại dữ liệu mỗi 30 giây"><i class="fa-solid fa-rotate" aria-hidden="true"></i> Tự cập nhật</button>' +
            '      <button type="button" class="ct-btn ct-hide-present" id="ct-reload"><i class="fa-solid fa-arrows-rotate" aria-hidden="true"></i> Tải lại</button>' +
            '      <button type="button" class="ct-btn primary ct-hide-present" id="ct-present"><i class="fa-solid fa-display" aria-hidden="true"></i> Trình chiếu</button>' +
            '      <button type="button" class="ct-btn ct-exit" id="ct-exit"><i class="fa-solid fa-xmark" aria-hidden="true"></i> Thoát trình chiếu</button>' +
            '    </div>' +
            '  </header>' +
            '  <div class="ct-body" id="ct-body"><div class="ct-wrap" id="ct-view"></div></div>' +
            '</div>';
        document.body.appendChild(root);
        A.root = root;
        tip = el('div', { class: 'ct-tip', hidden: 'hidden' });
        root.appendChild(tip);

        root.querySelectorAll('[data-go]').forEach(function (b) { b.addEventListener('click', function () { go(b.getAttribute('data-go')); }); });
        $('#ct-lock').addEventListener('click', lock);
        $('#ct-add-class').addEventListener('click', function () { A.root.classList.remove('nav-open'); classModal(null); });
        $('#ct-add-survey').addEventListener('click', function () { A.draft = null; go('#/new'); });
        $('#ct-menu').addEventListener('click', function () { root.classList.toggle('nav-open'); });
        $('#ct-reload').addEventListener('click', function () { refresh(false); });
        $('#ct-auto').addEventListener('click', toggleAuto);
        $('#ct-present').addEventListener('click', present);
        $('#ct-exit').addEventListener('click', unpresent);
        document.addEventListener('fullscreenchange', function () { if (!document.fullscreenElement) A.root && A.root.classList.remove('present'); });
        document.addEventListener('keydown', onKey);
        window.addEventListener('hashchange', route);
        document.body.style.overflow = 'hidden';
    }
    function onKey(e) {
        if (e.key === 'Escape') {
            var m = A.root && A.root.querySelector('.ct-modal');
            var q = A.root && A.root.querySelector('.ct-qrfull');
            if (m) m.remove(); else if (q) q.remove(); else unpresent();
        }
    }
    function setTitle(t, sub) {
        $('#ct-title').textContent = t;
        var s = $('#ct-subtitle'); s.textContent = '';
        if (sub) { if (typeof sub === 'string') s.textContent = sub; else s.appendChild(sub); }
        document.title = t + ' · Class Tool';
    }
    function present() {
        A.root.classList.add('present');
        var r = document.documentElement;
        if (r.requestFullscreen) r.requestFullscreen().catch(function () {});
    }
    function unpresent() {
        A.root.classList.remove('present');
        if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(function () {});
    }
    function toggleAuto() {
        A.auto = !A.auto;
        $('#ct-auto').classList.toggle('on', A.auto);
        if (A.timer) clearInterval(A.timer);
        A.timer = A.auto ? setInterval(function () { refresh(true); }, 30000) : null;
    }
    function lock() {
        if (A.timer) clearInterval(A.timer);
        document.removeEventListener('keydown', onKey);
        window.removeEventListener('hashchange', route);
        if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(function () {});
        A.root.remove(); A.root = null; A.pw = ''; A.ov = null; A.data = null; A.ks = null; A.draft = null; A.picked = null; A.grp = null;
        document.body.style.overflow = '';
        history.replaceState(null, '', location.pathname);
        if (A.onLock) A.onLock();
    }
    function stamp() {
        var d = new Date();
        $('#ct-updated').textContent = 'Cập nhật ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    }

    // ---------------------------------------------------------------- routing
    function go(hash) { A.root.classList.remove('nav-open'); if (location.hash === hash) route(); else location.hash = hash; }
    function parseHash() {
        var h = (location.hash || '#/').replace(/^#\/?/, '');
        var parts = h.split('/').map(function (x) { try { return decodeURIComponent(x); } catch (e) { return x; } });
        if (parts[0] === 'c' && parts.length >= 2) return { name: 'class', cls: parts[1], term: parts[2] || '' };
        if (parts[0] === 'g' && parts.length >= 2) return { name: 'groups', cls: parts[1], term: parts[2] || '' };
        if (parts[0] === 's' && parts[1]) return { name: 'survey', code: parts[1], tab: parts[2] === 'edit' || parts[2] === 'responses' ? parts[2] : 'stats' };
        if (parts[0] === 'new') return { name: 'survey', code: 'new', tab: 'edit' };
        if (parts[0] === 'library') return { name: 'library' };
        if (parts[0] === 'settings') return { name: 'settings' };
        return { name: 'overview' };
    }
    function classHash(c) { return '#/c/' + encodeURIComponent(c.cls) + '/' + encodeURIComponent(c.term); }
    function surveyHash(code) { return '#/s/' + encodeURIComponent(code); }
    function route() {
        var r = parseHash();
        var same = A.cur && A.cur.name === r.name && A.cur.code === r.code && A.cur.cls === r.cls && A.cur.term === r.term && A.cur.tab === r.tab;
        A.cur = r;
        if (!same) { A.flt = { fi: '', fv: '' }; A.xt = { r: '', c: '' }; A.data = null; }
        markNav();
        load(false);
    }
    function refresh(silent) { loadOverview(true).catch(function () { return null; }).then(function () { if (A.root) load(silent); }); }
    function load(silent) {
        var r = A.cur, view = $('#ct-view');
        if (silent && (A.root.querySelector('.ct-modal') || r.name === 'library' || r.name === 'settings' || r.name === 'groups' || r.tab === 'edit')) return; // never redraw over unsaved edits
        if (r.name === 'groups') { loadGroups(r, false); return; }
        if (r.name === 'settings') { renderSettings(); return; }
        if (r.name === 'library' || r.tab === 'edit') {
            view.replaceChildren(el('div', { class: 'ct-loading' }, 'Đang tải dữ liệu…'));
            if (r.name === 'library') setTitle('Thư viện câu hỏi'); else setTitle(r.code === 'new' ? 'Khảo sát mới' : 'Khảo sát ' + r.code);
            ensureKs(true).then(function () {
                if (A.cur !== r) return;
                stamp();
                if (r.name === 'library') renderLibrary(); else renderEditor(r.code);
            }, showError);
            return;
        }
        if (r.tab === 'responses') {
            if (!silent) { view.replaceChildren(el('div', { class: 'ct-loading' }, 'Đang tải dữ liệu…')); setTitle('Khảo sát ' + r.code); }
            call('ksListResponses', [r.code]).then(function (d) {
                if (A.cur !== r) return;
                stamp();
                var keep = $('#ct-body').scrollTop;
                renderResponses(r.code, d);
                if (silent) $('#ct-body').scrollTop = keep;
            }, function (e) { if (!silent) showError(e); });
            return;
        }
        if (r.name === 'overview') {
            if (A.fresh && A.ov) { A.fresh = false; renderOverview(A.ov); return; } // the login just read it
            if (!silent || !A.ov) view.replaceChildren(el('div', { class: 'ct-loading' }, 'Đang tải dữ liệu…'));
            loadOverview(silent).then(renderOverview, showError);
            return;
        }
        if (!silent) { view.replaceChildren(el('div', { class: 'ct-loading' }, 'Đang tải dữ liệu…')); setTitle(r.name === 'class' ? r.cls : 'Khảo sát ' + r.code); }
        var req = r.name === 'class' ? api('class', { cls: r.cls, term: r.term }) : api('survey', { code: r.code });
        req.then(function (d) {
            if (A.cur !== r) return;
            A.data = d; stamp();
            var keep = $('#ct-body').scrollTop;
            if (r.name === 'class') renderClass(d); else renderSurvey(d);
            if (silent) $('#ct-body').scrollTop = keep;
        }, function (e) { if (!silent) showError(e); });
    }
    function loadOverview(silent) {
        return api('overview').then(function (ov) {
            if (!A.root) return ov;
            A.ov = ov; stamp();
            $('#ct-sheet').textContent = ov.sheet || 'Đã kết nối';
            renderNav();
            return ov;
        }, function (e) {
            if (A.root) {
                $('#ct-sheet').textContent = 'Chưa kết nối dữ liệu';
                if (!A.ov) {
                    var why = 'Chưa đọc được dữ liệu từ bảng tính. Xem hướng dẫn kết nối ở màn hình chính.';
                    $('#ct-nav-classes').replaceChildren(el('div', { class: 'ct-empty-nav' }, why));
                    $('#ct-nav-surveys').replaceChildren(el('div', { class: 'ct-empty-nav' }, 'Danh sách hiện sau khi kết nối được.'));
                }
            }
            if (silent && A.ov) return A.ov;
            throw e;
        });
    }

    function renderNav() {
        var ov = A.ov, nc = $('#ct-nav-classes'), ns = $('#ct-nav-surveys');
        nc.textContent = ''; ns.textContent = '';
        var classes = ov.classes.slice().sort(function (a, b) { return (b.status === 'Mở') - (a.status === 'Mở'); });
        if (!classes.length) nc.appendChild(el('div', { class: 'ct-empty-nav' }, 'Chưa có lớp trong sheet Cấu hình.'));
        classes.forEach(function (c) {
            var b = el('button', { type: 'button', class: 'ct-item', 'data-key': 'c|' + c.cls + '|' + c.term, title: c.cls + ' · ' + c.term });
            b.appendChild(el('span', { class: 'ct-dot' + (c.status === 'Mở' ? ' open' : '') }));
            b.appendChild(el('span', { class: 'ct-name' }, c.cls));
            b.appendChild(el('span', { class: 'ct-meta' }, String(c.profiles)));
            b.addEventListener('click', function () { go(classHash(c)); });
            nc.appendChild(b);
        });
        var surveys = ov.surveys.slice().reverse().sort(function (a, b) { return (b.status === 'Mở') - (a.status === 'Mở'); });
        if (!surveys.length) ns.appendChild(el('div', { class: 'ct-empty-nav' }, 'Chưa có đợt khảo sát.'));
        surveys.forEach(function (s) {
            var b = el('button', { type: 'button', class: 'ct-item', 'data-key': 's|' + s.code, title: s.name });
            b.appendChild(el('span', { class: 'ct-dot' + (s.status === 'Mở' ? ' open' : '') }));
            b.appendChild(el('span', { class: 'ct-name' }, s.name));
            b.appendChild(el('span', { class: 'ct-meta' }, String(s.responses)));
            b.addEventListener('click', function () { go(surveyHash(s.code)); });
            ns.appendChild(b);
        });
        markNav();
    }
    function markNav() {
        if (!A.root) return;
        var r = A.cur || { name: 'overview' };
        var key = r.name === 'class' || r.name === 'groups' ? 'c|' + r.cls + '|' + r.term : r.name === 'survey' ? 's|' + r.code : '';
        A.root.querySelectorAll('.ct-item').forEach(function (b) {
            var go2 = b.getAttribute('data-go');
            var on = b.getAttribute('data-key') === key || (go2 === '#/' && r.name === 'overview') || (go2 === '#/settings' && r.name === 'settings') || (go2 === '#/library' && r.name === 'library');
            b.classList.toggle('on', on);
        });
    }

    // ---------------------------------------------------------------- errors and setup
    function setupCard(err) {
        var p = el('div', { class: 'ct-panel' });
        var hd = el('div', { class: 'ct-hd' }); hd.appendChild(el('h2', null, 'Kết nối dashboard với bảng tính')); p.appendChild(hd);
        var msg = { NO_EXEC: 'Trang chưa biết link ứng dụng web của Class Tool.',
                    NO_PASSWORD: 'Truy cập web đang tắt trong bảng tính (menu Class Tool > Mật khẩu dashboard web > Tắt truy cập web).',
                    BAD_PASSWORD: 'Mật khẩu vừa được đổi ở nơi khác. Bấm Khóa ở góc dưới thanh bên rồi đăng nhập bằng mật khẩu mới.',
                    NOT_API: 'Link /exec trong config.js đang trỏ tới bản triển khai cũ, chưa có tệp Api.gs. Trong Apps Script, mở Triển khai > Quản lý các lần triển khai, bấm bút chì, chọn Phiên bản mới rồi Triển khai.',
                    LOCKED: err.message,
                    NET: 'Không gọi được ứng dụng web Class Tool. Thường do một trong ba lý do: link /exec trong config.js không còn hoạt động (bản triển khai bị lưu trữ, hoặc đã tạo bản triển khai mới); bản triển khai chưa có tệp Api.gs; quyền truy cập chưa là Bất kỳ ai.' }[err.code] || err.message;
        p.appendChild(el('div', { class: err.code === 'LOCKED' ? 'ct-warnbox' : 'ct-errbox' }, msg));
        var ol = el('ol', { class: 'ct-steps' });
        ol.appendChild(el('li', { html: 'Tạo Google Sheet và triển khai ứng dụng web theo hướng dẫn cài đặt (Bước 1 đến 4). Lần triển khai mới nhất phải có tệp <code>Api.gs</code>.' }));
        ol.appendChild(el('li', { html: 'Dán link kết thúc bằng <code>/exec</code> vào tệp <code>class-tool/config.js</code> trên GitHub rồi bấm Commit changes.' }));
        ol.appendChild(el('li', { html: 'Bản triển khai phải để <b>Thực thi với tư cách: Tôi</b> và <b>Người có quyền truy cập: Bất kỳ ai</b>. Mặc định Google để Chỉ mình tôi, khi đó trang này và form học viên đều không mở được.' }));
        ol.appendChild(el('li', null, 'Quay lại đây, bấm Tải lại.'));
        p.appendChild(ol);
        if (err.code === 'NET' && EXEC_RE.test(A.exec)) {
            p.appendChild(el('div', { class: 'ct-note', style: 'margin-top:10px' }, 'Kiểm tra nhanh: bấm "Thử mở link /exec". Thấy form hồ sơ chia nhóm là bản triển khai chạy; khi đó cập nhật Phiên bản mới có Api.gs rồi bấm Tải lại. Thấy trang lỗi Google Drive: trong Apps Script mở Triển khai > Quản lý các lần triển khai, kiểm tra link ứng dụng web trùng link trong config.js, mục Thực thi với tư cách là Tôi, mục Người có quyền truy cập là Bất kỳ ai (không phải Bất kỳ ai có tài khoản Google, không phải chỉ người trong tổ chức). Sửa xong, thử lại link trong cửa sổ ẩn danh.'));
        }
        var row = el('div', { class: 'ct-toolbar', style: 'margin-top:12px' });
        var edit = el('a', { class: 'ct-btn', href: 'https://github.com/drnhphu/drnhphu.github.io/edit/main/class-tool/config.js', target: '_blank', rel: 'noopener' });
        edit.appendChild(el('i', { class: 'fa-brands fa-github', 'aria-hidden': 'true' })); edit.appendChild(document.createTextNode('Sửa config.js'));
        row.appendChild(edit);
        if (EXEC_RE.test(A.exec)) {
            var test = el('a', { class: 'ct-btn', href: A.exec, target: '_blank', rel: 'noopener' });
            test.appendChild(icon('fa-arrow-up-right-from-square')); test.appendChild(document.createTextNode('Thử mở link /exec'));
            row.appendChild(test);
        }
        row.appendChild(guideLink());
        row.appendChild(btn('Tải lại', 'primary', 'fa-arrows-rotate', function () { refresh(false); }));
        p.appendChild(row);
        return p;
    }
    function showError(err) {
        var view = $('#ct-view');
        if (['NO_EXEC', 'NO_PASSWORD', 'BAD_PASSWORD', 'LOCKED', 'NET', 'NOT_API'].indexOf(err.code) >= 0) {
            setTitle('Chưa đọc được dữ liệu');
            view.replaceChildren(setupCard(err));
            return;
        }
        view.replaceChildren(el('div', { class: 'ct-errbox' }, err.message || 'Có lỗi xảy ra.'));
    }

    // ---------------------------------------------------------------- overview
    function tile(label, value, sub) {
        var t = el('div', { class: 'ct-tile' });
        t.appendChild(el('div', { class: 'lab' }, label));
        t.appendChild(el('div', { class: 'val' }, value));
        if (sub) t.appendChild(el('div', { class: 'sub' }, sub));
        return t;
    }
    function statusChip(status) { return el('span', { class: 'ct-chip' + (status === 'Mở' ? ' open' : '') }, status); }
    function renderOverview(ov) {
        if (A.cur.name !== 'overview') return;
        setTitle('Tổng quan', ov.sheet ? 'Bảng tính ' + ov.sheet + ' · dữ liệu lúc ' + ov.now : '');
        var view = $('#ct-view'); view.textContent = '';
        var openC = ov.classes.filter(function (c) { return c.status === 'Mở'; });
        var openS = ov.surveys.filter(function (s) { return s.status === 'Mở'; });
        var tiles = el('div', { class: 'ct-tiles' });
        tiles.appendChild(tile('Lớp đang mở', fmt(openC.length, 0), ov.classes.length + ' lớp trong sheet Cấu hình'));
        tiles.appendChild(tile('Hồ sơ hợp lệ', fmt(ov.classes.reduce(function (s, c) { return s + c.profiles; }, 0), 0), 'cộng mọi lớp'));
        tiles.appendChild(tile('Khảo sát đang mở', fmt(openS.length, 0), ov.surveys.length + ' đợt khảo sát'));
        tiles.appendChild(tile('Phản hồi khảo sát', fmt(ov.surveys.reduce(function (s, x) { return s + x.responses; }, 0), 0), 'cộng mọi đợt'));
        view.appendChild(tiles);

        var pc = el('div', { class: 'ct-panel' }), hd = el('div', { class: 'ct-hd' });
        hd.appendChild(el('h2', null, 'Lớp học')); pc.appendChild(hd);
        if (!ov.classes.length) pc.appendChild(el('div', { class: 'ct-note' }, 'Chưa có lớp. Thêm lớp ở sheet Cấu hình của bảng tính.'));
        else {
            var t = el('table'), th = el('thead'), tr = el('tr');
            ['Lớp', 'Học kỳ', 'Trạng thái', 'Hồ sơ', 'Nhóm đã lưu'].forEach(function (h, i) { tr.appendChild(el('th', { class: i >= 3 ? 'n' : '' }, h)); });
            th.appendChild(tr); t.appendChild(th);
            var tb = el('tbody');
            ov.classes.forEach(function (c) {
                var r = el('tr', { class: 'ct-click', tabindex: '0' });
                r.appendChild(el('td', { style: 'font-weight:600' }, c.cls));
                r.appendChild(el('td', null, c.term));
                var st = el('td'); st.appendChild(statusChip(c.status)); r.appendChild(st);
                r.appendChild(el('td', { class: 'n' }, fmt(c.profiles, 0)));
                r.appendChild(el('td', { class: 'n' }, c.groups ? fmt(c.groups, 0) : ''));
                var open = function () { go(classHash(c)); };
                r.addEventListener('click', open); r.addEventListener('keydown', function (e) { if (e.key === 'Enter') open(); });
                tb.appendChild(r);
            });
            t.appendChild(tb); pc.appendChild(t);
        }
        view.appendChild(pc);

        var ps = el('div', { class: 'ct-panel' }), hs = el('div', { class: 'ct-hd' });
        hs.appendChild(el('h2', null, 'Khảo sát')); ps.appendChild(hs);
        if (!ov.surveys.length) ps.appendChild(el('div', { class: 'ct-note' }, 'Chưa có đợt khảo sát. Bấm dấu + cạnh mục Khảo sát ở thanh bên để tạo.'));
        else {
            var t2 = el('table'), th2 = el('thead'), tr2 = el('tr');
            ['Đợt khảo sát', 'Lớp', 'Trạng thái', 'Ngày tạo', 'Phản hồi'].forEach(function (h, i) { tr2.appendChild(el('th', { class: i === 4 ? 'n' : '' }, h)); });
            th2.appendChild(tr2); t2.appendChild(th2);
            var tb2 = el('tbody');
            ov.surveys.slice().reverse().forEach(function (s) {
                var r = el('tr', { class: 'ct-click', tabindex: '0' });
                r.appendChild(el('td', { style: 'font-weight:600' }, s.name));
                r.appendChild(el('td', null, [s.cls, s.term].filter(Boolean).join(' · ')));
                var st = el('td'); st.appendChild(statusChip(s.status)); r.appendChild(st);
                r.appendChild(el('td', { class: 'ct-nowrap' }, s.created || ''));
                r.appendChild(el('td', { class: 'n' }, fmt(s.responses, 0)));
                var open = function () { go(surveyHash(s.code)); };
                r.addEventListener('click', open); r.addEventListener('keydown', function (e) { if (e.key === 'Enter') open(); });
                tb2.appendChild(r);
            });
            t2.appendChild(tb2); ps.appendChild(t2);
        }
        view.appendChild(ps);
    }

    // ---------------------------------------------------------------- class screen
    function panelPrefs(d) { return Object.assign({}, DEFAULT_PANELS, store('ct-panels:' + d.cls + '|' + d.term) || {}); }
    function renderClass(d) {
        var sub = el('span');
        sub.appendChild(statusChip(d.status));
        sub.appendChild(document.createTextNode(' ' + (d.term ? d.term + ' · ' : '') + d.people.filter(function (p) { return !p.stale; }).length + ' hồ sơ hợp lệ'));
        setTitle(d.cls, sub);
        var view = $('#ct-view'); view.textContent = '';
        var prefs = panelPrefs(d);
        view.appendChild(classActions(d));

        var bar = el('div', { class: 'ct-toolbar ct-hide-present' });
        bar.appendChild(el('span', { class: 'ct-muted' }, 'Hiện trên màn hình:'));
        PANELS.forEach(function (p) {
            var b = btn(p.label, prefs[p.key] ? 'on' : '', p.icon, function () {
                prefs[p.key] = !prefs[p.key];
                store('ct-panels:' + d.cls + '|' + d.term, prefs);
                renderClass(d);
            });
            b.setAttribute('aria-pressed', prefs[p.key] ? 'true' : 'false');
            bar.appendChild(b);
        });
        view.appendChild(bar);

        var active = d.people.filter(function (p) { return !p.stale; });
        var tiles = el('div', { class: 'ct-tiles' });
        tiles.appendChild(tile('Hồ sơ hợp lệ', fmt(active.length, 0), d.term));
        tiles.appendChild(tile('Nhóm đã lưu', d.saved ? fmt(d.saved.groups.length, 0) : '0', d.saved ? d.saved.label : 'chưa chia nhóm'));
        tiles.appendChild(tile('Người mới chưa vào nhóm', fmt(d.newcomers, 0), d.newcomers ? 'xếp ở màn Chia nhóm' : ''));
        tiles.appendChild(tile('Khảo sát của lớp', fmt(d.surveys.length, 0), d.surveys.reduce(function (s, x) { return s + x.responses; }, 0) + ' phản hồi'));
        view.appendChild(tiles);

        if (!PANELS.some(function (p) { return prefs[p.key]; })) {
            view.appendChild(el('div', { class: 'ct-note' }, 'Chưa chọn phần nào. Bấm các nút ở trên để chọn phần hiện trên màn hình.'));
        }
        if (prefs.profile) view.appendChild(profilePanel(d, active));
        if (prefs.groups) view.appendChild(groupsPanel(d));
        if (prefs.surveys) view.appendChild(classSurveysPanel(d));
        if (prefs.qr) view.appendChild(qrPanel(d));
    }
    function panel(title, actions) {
        var p = el('section', { class: 'ct-panel' }), hd = el('div', { class: 'ct-hd' });
        hd.appendChild(el('h2', null, title));
        if (actions) { var a = el('div', { class: 'ct-actions ct-hide-present' }); actions.forEach(function (x) { a.appendChild(x); }); hd.appendChild(a); }
        p.appendChild(hd);
        return p;
    }
    function profilePanel(d, people) {
        var p = panel('Cơ cấu lớp');
        if (!people.length) { p.appendChild(el('div', { class: 'ct-note' }, 'Lớp chưa có hồ sơ hợp lệ.')); return p; }
        var cards = el('div', { class: 'ct-cards' });
        PROFILE_FIELDS.forEach(function (f) {
            if (d.shown && d.shown[f.key] === false) return;
            var options = (d.lists && d.lists[f.key]) || [];
            var counts = {}, answered = 0;
            people.forEach(function (x) {
                var v = String(x[f.key] || '').trim();
                if (!v) return;
                answered++;
                var cat = options.indexOf(v) >= 0 ? v : null;
                if (!cat && isOther(v)) cat = options.filter(isOther)[0] || 'Khác';
                if (!cat) cat = v;
                counts[cat] = (counts[cat] || 0) + 1;
            });
            if (!answered) return;
            var cats = options.slice();
            Object.keys(counts).forEach(function (k) { if (cats.indexOf(k) < 0) cats.push(k); });
            var list = cats.map(function (k, i) { return { label: k, n: counts[k] || 0, idx: i }; });
            if (A.opts.order === 'count') list.sort(function (a, b) { return b.n - a.n; });
            var c = card(f.vi, answered + '/' + people.length + ' đã điền');
            var kind = chartKind(c, { scope: 'class:' + d.cls + '|' + d.term, key: f.key, redraw: function () { renderClass(d); } },
                ['bar', 'col', 'pie'], list.length >= 2 && list.length <= PIE_MAX ? 'pie' : 'bar');
            drawCats(c, kind, list, answered, 'trong ' + answered + ' người đã điền');
            cards.appendChild(c);
        });
        if (!d.shown || d.shown.exp !== false) {
            var xs = people.map(function (x) { return x.exp; }).filter(function (v) { return typeof v === 'number'; });
            if (xs.length) {
                var c2 = card('Số năm kinh nghiệm', xs.length + '/' + people.length + ' đã điền');
                histChart(c2, xs);
                var s = describe(xs);
                c2.appendChild(el('div', { class: 'ct-desc' }, 'Trung bình ' + fmt(s.mean, 1) + ' năm · Trung vị ' + fmt(s.median, 1) + ' · Từ ' + fmt(s.min) + ' đến ' + fmt(s.max) + ' năm'));
                cards.appendChild(c2);
            }
        }
        if (!d.shown || d.shown.org !== false) {
            var orgs = {};
            people.forEach(function (x) { var k = norm(x.org); if (k) orgs[k] = (orgs[k] || 0) + 1; });
            var keys = Object.keys(orgs);
            if (keys.length) {
                var shared = keys.filter(function (k) { return orgs[k] > 1; }).reduce(function (s, k) { return s + orgs[k]; }, 0);
                var c3 = card('Công ty', keys.length + ' công ty khác nhau');
                c3.appendChild(el('div', { class: 'ct-desc', style: 'margin-top:0' }, keys.length + ' công ty hoặc tổ chức khác nhau. ' +
                    (shared ? shared + ' người có ít nhất một đồng nghiệp cùng công ty trong lớp.' : 'Không có hai người nào cùng công ty.')));
                cards.appendChild(c3);
            }
        }
        if (!cards.children.length) p.appendChild(el('div', { class: 'ct-note' }, 'Các trường thông tin của lớp này đều để trống hoặc đang ẩn.'));
        p.appendChild(cards);
        return p;
    }
    function groupsPanel(d) {
        var p = panel('Nhóm đã chia');
        if (!d.saved) {
            p.appendChild(el('div', { class: 'ct-note' }, 'Lớp này chưa lưu nhóm. Bấm Chia nhóm ở đầu trang, xem trước rồi bấm Lưu.'));
            return p;
        }
        p.appendChild(el('div', { class: 'ct-muted', style: 'margin:-6px 0 12px' }, d.saved.label + ' · ' + d.saved.groups.length + ' nhóm'));
        var byKey = {};
        d.people.forEach(function (x) { byKey[x.key] = x; });
        var stat = {};
        d.saved.stats.groups.forEach(function (s) { stat[s.name] = s; });
        var grid = el('div', { class: 'ct-groups' });
        d.saved.groups.forEach(function (g) {
            var s = stat[g.name] || {};
            var box = el('div', { class: 'ct-group' + (s.flagged ? ' flag' : '') });
            var h = el('h3'); h.appendChild(document.createTextNode(g.name)); h.appendChild(el('span', null, g.keys.length + ' người'));
            box.appendChild(h);
            var facts = el('div', { class: 'ct-facts' });
            if (s.distinct) {
                if (s.distinct.func) facts.appendChild(el('span', { class: 'ct-chip' }, s.distinct.func + ' chức năng'));
                if (s.distinct.ind) facts.appendChild(el('span', { class: 'ct-chip' }, s.distinct.ind + ' ngành'));
            }
            if (s.exp) facts.appendChild(el('span', { class: 'ct-chip' }, 'KN TB ' + fmt(s.exp.mean) + ' năm'));
            if (s.sameOrg && s.sameOrg.length) facts.appendChild(el('span', { class: 'ct-chip warn' }, 'Cùng công ty'));
            if (facts.children.length) box.appendChild(facts);
            var ul = el('ul');
            g.keys.forEach(function (k) {
                var x = byKey[k];
                if (!x) return;
                ul.appendChild(el('li', { class: x.stale ? 'stale' : '', title: x.stale ? 'Hồ sơ không còn hiệu lực' : '' }, x.label));
            });
            box.appendChild(ul);
            grid.appendChild(box);
        });
        p.appendChild(grid);
        if (d.saved.stats.violations.length) {
            var w = el('div', { class: 'ct-warnbox ct-hide-present', style: 'margin-top:12px' });
            w.textContent = 'Ràng buộc chưa thỏa: ' + d.saved.stats.violations.join('; ') + '.';
            p.appendChild(w);
        }
        return p;
    }
    function classSurveysPanel(d) {
        var p = panel('Khảo sát của lớp');
        if (!d.surveys.length) {
            p.appendChild(el('div', { class: 'ct-note' }, 'Chưa có đợt khảo sát nào ghi lớp ' + d.cls + '. Bấm dấu + cạnh mục Khảo sát ở thanh bên, rồi chọn lớp ' + d.cls + ' trong ô Lớp.'));
            return p;
        }
        var t = el('table'), th = el('thead'), tr = el('tr');
        ['Đợt khảo sát', 'Trạng thái', 'Phản hồi', ''].forEach(function (h, i) { tr.appendChild(el('th', { class: i === 2 ? 'n' : '' }, h)); });
        th.appendChild(tr); t.appendChild(th);
        var tb = el('tbody');
        d.surveys.forEach(function (s) {
            var r = el('tr');
            r.appendChild(el('td', { style: 'font-weight:600' }, s.name));
            var st = el('td'); st.appendChild(statusChip(s.status)); r.appendChild(st);
            r.appendChild(el('td', { class: 'n' }, fmt(s.responses, 0)));
            var act = el('td', { class: 'ct-nowrap', style: 'text-align:right' });
            act.appendChild(btn('Thống kê', 'sm', 'fa-chart-column', function () { go(surveyHash(s.code)); }));
            act.appendChild(document.createTextNode(' '));
            act.appendChild(btn('QR', 'sm ct-hide-present', 'fa-qrcode', function () { qrFull(s.name, surveyLink(d.baseUrl, s.code), s.code); }));
            act.appendChild(document.createTextNode(' '));
            act.appendChild(openToggle(s, function () { load(true); }));
            r.appendChild(act);
            tb.appendChild(r);
        });
        t.appendChild(tb); p.appendChild(t);
        return p;
    }
    function openToggle(s, after) {
        var open = s.status === 'Mở';
        var b = btn(open ? 'Đóng khảo sát' : 'Mở khảo sát', 'sm ct-hide-present' + (open ? ' danger' : ''), open ? 'fa-lock' : 'fa-lock-open');
        b.addEventListener('click', function () {
            b.disabled = true;
            api('setSurveyOpen', { code: s.code, open: !open }).then(function () {
                return loadOverview(true);
            }).then(after, function (e) { b.disabled = false; fail(e); });
        });
        return b;
    }
    function qrPanel(d) {
        var p = panel('Mã QR cho học viên');
        var grid = el('div', { class: 'ct-qrs' });
        var add = function (title, url, code) {
            var c = el('div', { class: 'ct-qrcard' });
            var img = el('img', { alt: 'Mã QR: ' + title, src: qrDataUrl(url, 6) });
            c.appendChild(img);
            c.appendChild(el('div', { style: 'font-weight:600' }, title));
            c.appendChild(el('div', { class: 'u' }, url));
            var b = btn('Phóng to', 'sm ct-hide-present', 'fa-expand', function () { qrFull(title, url, code); });
            b.style.marginTop = '8px';
            c.appendChild(b);
            grid.appendChild(c);
        };
        add('Hồ sơ chia nhóm · ' + d.cls, formBase(d.baseUrl), null);
        d.surveys.filter(function (s) { return s.status === 'Mở'; }).forEach(function (s) { add(s.name, surveyLink(d.baseUrl, s.code), s.code); });
        p.appendChild(grid);
        if (!d.baseUrl) p.appendChild(el('div', { class: 'ct-small' }, 'Bảng tính chưa lưu link gốc của form, nên mã QR dùng địa chỉ ' + SITE_FORM + '.'));
        return p;
    }
    function qrFull(title, url, code) {
        var old = A.root.querySelector('.ct-qrfull'); if (old) old.remove();
        var box = el('div', { class: 'ct-qrfull', role: 'dialog', 'aria-label': 'Mã QR' });
        var acts = el('div', { class: 'ct-actions' });
        var dl = el('a', { class: 'ct-btn', download: 'QR ' + (code || 'ho so') + '.gif', href: qrDataUrl(url, 16) });
        dl.appendChild(icon('fa-download')); dl.appendChild(document.createTextNode('Tải ảnh'));
        acts.appendChild(dl);
        acts.appendChild(btn('Đóng', '', 'fa-xmark', function () { box.remove(); }));
        box.appendChild(acts);
        box.appendChild(el('h2', null, title));
        box.appendChild(el('img', { alt: 'Mã QR: ' + title, src: qrDataUrl(url, 12) }));
        box.appendChild(el('div', { class: 'u' }, url));
        var upd = null;
        if (code) {
            var live = el('div', { class: 'live' });
            upd = function () {
                if (!box.isConnected) return;
                var s = (A.ov && A.ov.surveys || []).filter(function (x) { return x.code === code; })[0];
                live.textContent = s ? s.responses + ' phản hồi' : '';
            };
            box.appendChild(live);
            var t = setInterval(function () { if (!box.isConnected) return clearInterval(t); loadOverview(true).then(upd); }, 15000);
        }
        A.root.appendChild(box);
        if (code) upd();
    }

    // ---------------------------------------------------------------- survey screen: data shaping
    function categorize(f, v) {
        if (v === '' || v === null || v === undefined) return null;
        if (f.options.indexOf(v) >= 0) return { cat: v };
        for (var i = 0; i < f.options.length; i++) {
            var o = f.options[i];
            if (isOther(o) && v.indexOf(o + ': ') === 0) return { cat: o, text: v.slice(o.length + 2) };
        }
        if (isOther(v)) {
            var oth = f.options.filter(isOther)[0];
            if (oth) return { cat: oth, text: v.replace(/^[^:]*:\s*/, '') };
        }
        return { cat: v, legacy: true };
    }
    function choiceCats(f, values) {
        var counts = {}, texts = {}, legacy = {}, answered = 0;
        values.forEach(function (v) {
            var items = f.type === TY.MULTI ? (v || []) : [v];
            var any = false, seen = {};
            items.forEach(function (it) {
                var c = categorize(f, it); if (!c) return;
                any = true;
                if (!seen[c.cat]) { counts[c.cat] = (counts[c.cat] || 0) + 1; seen[c.cat] = true; }
                if (c.legacy) legacy[c.cat] = true;
                if (c.text) texts[c.text] = (texts[c.text] || 0) + 1;
            });
            if (any) answered++;
        });
        var cats = f.options.slice();
        Object.keys(counts).forEach(function (k) { if (cats.indexOf(k) < 0) cats.push(k); });
        var list = cats.map(function (k, i) { return { label: k, n: counts[k] || 0, legacy: !!legacy[k], idx: i }; });
        if (A.opts.order === 'count') list.sort(function (a, b) { return b.n - a.n; });
        return { list: list, answered: answered, texts: texts };
    }
    function isAnswered(f, v) {
        if (f.type === TY.MULTI) return !!(v && v.length);
        if (f.type === TY.GRID) return !!(v && v.some(function (x) { return x !== null; }));
        return v !== '' && v !== null && v !== undefined;
    }
    function filteredRows(d) {
        var fi = A.flt.fi, fv = A.flt.fv;
        if (fi === '' || fv === '' || !d.fields[Number(fi)]) return d.rows;
        var f = d.fields[Number(fi)];
        return d.rows.filter(function (r) {
            var items = f.type === TY.MULTI ? (r[Number(fi)] || []) : [r[Number(fi)]];
            return items.some(function (it) { var c = categorize(f, it); return c && c.cat === fv; });
        });
    }

    // ---------------------------------------------------------------- statistics
    function describe(xs) {
        var a = xs.slice().sort(function (p, q) { return p - q; }), n = a.length;
        if (!n) return null;
        var mean = a.reduce(function (s, v) { return s + v; }, 0) / n;
        var sd = n > 1 ? Math.sqrt(a.reduce(function (s, v) { return s + (v - mean) * (v - mean); }, 0) / (n - 1)) : 0;
        var q = function (p) { var h = (n - 1) * p, lo = Math.floor(h); return a[lo] + (h - lo) * (a[Math.min(lo + 1, n - 1)] - a[lo]); };
        return { n: n, mean: mean, sd: sd, median: q(0.5), q1: q(0.25), q3: q(0.75), min: a[0], max: a[n - 1] };
    }
    function variance(xs) {
        var n = xs.length; if (n < 2) return 0;
        var m = xs.reduce(function (s, v) { return s + v; }, 0) / n;
        return xs.reduce(function (s, v) { return s + (v - m) * (v - m); }, 0) / (n - 1);
    }
    function cronbach(values, k) {
        var complete = values.filter(function (v) { return v && v.length === k && v.every(function (x) { return x !== null; }); });
        if (k < 2 || complete.length < 3) return { alpha: null, n: complete.length };
        var itemVar = 0;
        for (var i = 0; i < k; i++) itemVar += variance(complete.map(function (v) { return v[i]; }));
        var totVar = variance(complete.map(function (v) { return v.reduce(function (s, x) { return s + x; }, 0); }));
        return { alpha: totVar > 0 ? k / (k - 1) * (1 - itemVar / totVar) : null, n: complete.length };
    }
    function histogram(xs) {
        var min = Math.min.apply(null, xs), max = Math.max.apply(null, xs);
        var ints = xs.every(function (v) { return Math.round(v) === v; });
        var w;
        if (ints && max - min <= 12) w = 1;
        else {
            var steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000], span = max - min || 1;
            w = steps.filter(function (s) { return span / s <= 10; })[0] || Math.pow(10, Math.ceil(Math.log10(span / 10)));
        }
        var start = Math.floor(min / w) * w, bins = [];
        for (var b = start; b <= max; b += w) bins.push({ lo: b, hi: b + w, n: 0 });
        xs.forEach(function (v) { var k = Math.min(bins.length - 1, Math.floor((v - start) / w)); bins[k].n++; });
        bins.forEach(function (bn) {
            bn.label = w === 1 && ints ? fmt(bn.lo) : (ints ? fmt(bn.lo) + '-' + fmt(bn.hi - 1) : fmt(bn.lo) + '-<' + fmt(bn.hi));
            bn.long = w === 1 && ints ? fmt(bn.lo) : 'từ ' + fmt(bn.lo) + ' đến dưới ' + fmt(bn.hi);
        });
        return bins;
    }
    function gammaln(x) {
        var c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
        var y = x, tmp = x + 5.5; tmp -= (x + 0.5) * Math.log(tmp);
        var ser = 1.000000000190015;
        for (var j = 0; j < 6; j++) ser += c[j] / ++y;
        return -tmp + Math.log(2.5066282746310005 * ser / x);
    }
    function gammaQ(a, x) {
        if (x <= 0) return 1;
        if (x < a + 1) {
            var ap = a, sum = 1 / a, del = sum;
            for (var n = 0; n < 1000; n++) { ap++; del *= x / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 1e-15) break; }
            return 1 - sum * Math.exp(-x + a * Math.log(x) - gammaln(a));
        }
        var b = x + 1 - a, c = 1e300, d = 1 / b, h = d;
        for (var i = 1; i < 1000; i++) {
            var an = -i * (i - a); b += 2;
            d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300;
            c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300;
            d = 1 / d; var dl = d * c; h *= dl;
            if (Math.abs(dl - 1) < 1e-15) break;
        }
        return Math.exp(-x + a * Math.log(x) - gammaln(a)) * h;
    }
    function chiSquare(table) {
        var R = table.length, C = table[0].length, n = 0, rs = [], cs = [];
        for (var j = 0; j < C; j++) cs.push(0);
        table.forEach(function (row) { var s = 0; row.forEach(function (v, jj) { s += v; cs[jj] += v; }); rs.push(s); n += s; });
        var chi = 0, low = 0, tiny = false;
        for (var i = 0; i < R; i++) for (var k = 0; k < C; k++) {
            var e = rs[i] * cs[k] / n;
            chi += (table[i][k] - e) * (table[i][k] - e) / e;
            if (e < 5) low++;
            if (e < 1) tiny = true;
        }
        var df = (R - 1) * (C - 1);
        return { chi: chi, df: df, p: gammaQ(df / 2, chi / 2), v: Math.sqrt(chi / (n * Math.min(R - 1, C - 1))), n: n, lowShare: low / (R * C), tiny: tiny };
    }
    function pText(p) { return p < 0.001 ? 'p < 0,001' : 'p = ' + fmt(p, 3); }

    // ---------------------------------------------------------------- chart pieces
    function card(title, meta, wide) {
        var c = el('div', { class: 'ct-card' + (wide ? ' wide' : '') }), hd = el('div', { class: 'ct-hd' });
        hd.appendChild(el('h3', null, title));
        if (meta) hd.appendChild(el('span', { class: 'ct-muted ct-nowrap' }, meta));
        c.appendChild(hd);
        return c;
    }
    function table(head, rows, numericFrom) {
        var t = el('table'), th = el('thead'), tr = el('tr');
        head.forEach(function (h, i) { tr.appendChild(el('th', { class: i >= numericFrom ? 'n' : '' }, h)); });
        th.appendChild(tr); t.appendChild(th);
        var tb = el('tbody');
        rows.forEach(function (r) { var x = el('tr'); r.forEach(function (v, i) { x.appendChild(el('td', { class: i >= numericFrom ? 'n' : '' }, v)); }); tb.appendChild(x); });
        t.appendChild(tb);
        return t;
    }
    function shade(share) {
        var steps = ['#ffffff', '#cce3fd', '#b6d5f8', '#9dc8f7', '#84b9f3', '#6aabf1', '#519ced', '#338ced', '#257de0', '#2370cd', '#1b64be'];
        var k = Math.max(0, Math.min(steps.length - 1, Math.round(share * (steps.length - 1))));
        return { bg: steps[k], fg: k >= 8 ? '#ffffff' : '#1d2330' };
    }
    function bars(c, list, base, tipBase) {
        var max = Math.max.apply(null, list.map(function (x) { return x.n; })) || 1;
        var g = el('div', { class: 'ct-bars' });
        list.forEach(function (x) {
            g.appendChild(el('div', { class: 'lab' + (x.legacy ? ' legacy' : '') }, x.short || shortLabel(x.label)));
            var lane = el('div', { class: 'lane' });
            var bar = el('div', { class: 'ct-bar' + (x.n ? '' : ' zero') });
            if (x.n) bar.style.width = (x.n / max * 82) + '%';
            lane.appendChild(bar);
            lane.appendChild(el('span', { class: 'ct-val' }, A.opts.unit === 'pct' ? fmt(pct(x.n, base)) + '%' : fmt(x.n, 0)));
            hover(lane, x.label + ': ' + x.n + ' người, ' + fmt(pct(x.n, base)) + '% ' + tipBase);
            g.appendChild(lane);
        });
        c.appendChild(g);
    }
    function histChart(c, xs) {
        var bins = histogram(xs), n = xs.length;
        var max = Math.max.apply(null, bins.map(function (b) { return b.n; })) || 1;
        var h = el('div', { class: 'ct-hist' }), labels = el('div', { class: 'ct-hlabels' });
        bins.forEach(function (b) {
            var w = el('div', { class: 'colw' });
            w.appendChild(el('div', { class: 'cv' }, b.n ? (A.opts.unit === 'pct' ? fmt(pct(b.n, n), 0) + '%' : String(b.n)) : ''));
            var col = el('div', { class: 'col' }); col.style.height = b.n ? (b.n / max * 100) + '%' : '0';
            w.appendChild(col);
            hover(w, b.long + ': ' + b.n + ' người (' + fmt(pct(b.n, n)) + '%)');
            h.appendChild(w);
            labels.appendChild(el('div', null, b.label));
        });
        c.appendChild(h); c.appendChild(labels);
    }
    // Chart type per question: horizontal bars, columns or pie, remembered on this computer.
    // Pie colours: categorical slots 1-6 in fixed order (adjacent and wrap-around pairs validated: colour-blind
    // ΔE >= 8, normal vision ΔE >= 15); past six slices the smallest fold into a grey rest slice.
    // Ordered scales use one blue ramp, light to dark, interpolated in OKLab and validated for each length.
    var CAT = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17'];
    var CAT_INK = ['#ffffff', '#ffffff', '#ffffff', '#0b0b0b', '#ffffff', '#ffffff'];
    var REST = '#c2c2c2';
    var RAMPS = {
        2: ['#84b9f3', '#0e3d7e'],
        3: ['#84b9f3', '#4879b7', '#0e3d7e'],
        4: ['#84b9f3', '#5c8ecb', '#3565a4', '#0e3d7e'],
        5: ['#84b9f3', '#6699d5', '#4879b7', '#2b5b9a', '#0e3d7e'],
        6: ['#84b9f3', '#6c9fdb', '#5486c3', '#3d6dac', '#265595', '#0e3d7e'],
        7: ['#84b9f3', '#70a3df', '#5c8ecb', '#4879b7', '#3565a4', '#225191', '#0e3d7e']
    };
    var PIE_MAX = 6;
    var KIND_LABEL = { bar: 'Cột ngang', col: 'Cột đứng', pie: 'Biểu đồ tròn' };
    var KIND_ICON = { bar: 'fa-chart-bar', col: 'fa-chart-column', pie: 'fa-chart-pie' };
    function keepScroll(fn) { var b = $('#ct-body'), t = b ? b.scrollTop : 0; fn(); if (b) b.scrollTop = t; }
    function chartPrefs(scope) { return store('ct-chart:' + scope) || {}; }
    /** Picks the remembered chart type for one question, else the default, and puts the switch in the card head. */
    function chartKind(c, ctx, kinds, def) {
        var saved = chartPrefs(ctx.scope)[ctx.key];
        var cur = kinds.indexOf(saved) >= 0 ? saved : def;
        if (ctx.table) return cur;
        var g = el('div', { class: 'ct-kind ct-hide-present', role: 'group', 'aria-label': 'Kiểu biểu đồ' });
        kinds.forEach(function (k) {
            var b = el('button', { type: 'button', class: k === cur ? 'on' : '', title: KIND_LABEL[k], 'aria-label': KIND_LABEL[k], 'aria-pressed': k === cur ? 'true' : 'false' });
            b.appendChild(icon(KIND_ICON[k]));
            b.addEventListener('click', function () {
                if (k === cur) return;
                var p = chartPrefs(ctx.scope); p[ctx.key] = k; store('ct-chart:' + ctx.scope, p);
                keepScroll(ctx.redraw);
            });
            g.appendChild(b);
        });
        var hd = c.querySelector('.ct-hd');
        hd.insertBefore(g, hd.querySelector('.ct-hide'));
        return cur;
    }
    /** Bars or columns drop options nobody chose when there are many; returns how many were dropped. */
    function drawCats(c, kind, list, base, tipBase, opts) {
        if (kind === 'pie') { pieChart(c, list, base, tipBase, opts); return 0; }
        var shown = list.length > 8 ? list.filter(function (x) { return x.n > 0; }) : list;
        if (kind === 'col') colChart(c, shown, base, tipBase); else bars(c, shown, base, tipBase);
        return list.length - shown.length;
    }
    function valText(n, base) { return A.opts.unit === 'pct' ? fmt(pct(n, base)) + '%' : fmt(n, 0); }
    function colChart(c, list, base, tipBase) {
        var max = Math.max.apply(null, list.map(function (x) { return x.n; })) || 1;
        // Each column keeps room for its label; with many options the chart scrolls sideways instead of breaking words.
        var outer = el('div', { class: 'ct-cols-wrap' }), inner = el('div', { style: 'min-width:' + (list.length * 68) + 'px' });
        var h = el('div', { class: 'ct-hist ct-cols' }), labels = el('div', { class: 'ct-hlabels ct-clabels' });
        list.forEach(function (x) {
            var w = el('div', { class: 'colw' });
            w.appendChild(el('div', { class: 'cv' }, valText(x.n, base)));
            var col = el('div', { class: 'col' + (x.n ? '' : ' zero') });
            if (x.n) col.style.height = (x.n / max * 100) + '%';
            w.appendChild(col);
            hover(w, x.label + ': ' + x.n + ' người, ' + fmt(pct(x.n, base)) + '% ' + tipBase);
            h.appendChild(w);
            labels.appendChild(el('div', { class: x.legacy ? 'legacy' : '' }, x.short || shortLabel(x.label)));
        });
        inner.appendChild(h); inner.appendChild(labels); outer.appendChild(inner); c.appendChild(outer);
    }
    /** White or near-black, whichever reads better on the fill. */
    function inkOn(hex) {
        var lum = [1, 3, 5].map(function (i) { var v = parseInt(hex.substr(i, 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
        var L = 0.2126 * lum[0] + 0.7152 * lum[1] + 0.0722 * lum[2];
        return 1.05 / (L + 0.05) >= (L + 0.05) / 0.0534 ? '#ffffff' : '#0b0b0b';
    }
    function svgEl(tag, attrs) {
        var e = document.createElementNS('http://www.w3.org/2000/svg', tag);
        Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
        return e;
    }
    /**
     * Pie of the options people chose, starting at 12 o'clock and going clockwise in the list's order.
     * opts.points: number of points of an ordered scale (blue ramp coloured by x.idx); otherwise categorical.
     */
    function pieChart(c, list, base, tipBase, opts) {
        opts = opts || {};
        var items = list.filter(function (x) { return x.n > 0; });
        var zeros = list.filter(function (x) { return !x.n; });
        var restParts = [];
        if (!opts.points && items.length > PIE_MAX) {
            var keep = items.slice().sort(function (a, b) { return b.n - a.n || a.idx - b.idx; }).slice(0, PIE_MAX - 1);
            restParts = items.filter(function (x) { return keep.indexOf(x) < 0; });
            items = items.filter(function (x) { return keep.indexOf(x) >= 0; });
        }
        // Colour follows the option: by its place in the option list when all fit, else by place among the slices.
        var byIdx = items.slice().sort(function (a, b) { return a.idx - b.idx; });
        items.forEach(function (x) {
            var k;
            if (opts.points) { x.fill = RAMPS[opts.points][x.idx]; x.ink = inkOn(x.fill); return; }
            k = list.length <= PIE_MAX ? x.idx : byIdx.indexOf(x);
            x.fill = CAT[k]; x.ink = CAT_INK[k];
        });
        if (restParts.length) {
            items.push({ label: 'Các lựa chọn còn lại', short: 'Các lựa chọn còn lại (' + restParts.length + ')', rest: true, fill: REST, ink: '#0b0b0b',
                n: restParts.reduce(function (s, x) { return s + x.n; }, 0) });
        }
        var total = items.reduce(function (s, x) { return s + x.n; }, 0);
        var wrap = el('div', { class: 'ct-pie' });
        var svg = svgEl('svg', { viewBox: '0 0 200 200', role: 'img',
            'aria-label': 'Biểu đồ tròn: ' + items.map(function (x) { return shortLabel(x.label) + ' ' + fmt(pct(x.n, base)) + '%'; }).join(', ') });
        var cx = 100, cy = 100, r = 97, a0 = -Math.PI / 2;
        var labelsLayer = [];
        items.forEach(function (x) {
            var frac = x.n / total, a1 = a0 + frac * 2 * Math.PI, shape;
            if (frac >= 0.9999) shape = svgEl('circle', { cx: cx, cy: cy, r: r });
            else {
                var p0 = [cx + r * Math.cos(a0), cy + r * Math.sin(a0)], p1 = [cx + r * Math.cos(a1), cy + r * Math.sin(a1)];
                shape = svgEl('path', { d: 'M' + cx + ' ' + cy + 'L' + p0[0].toFixed(2) + ' ' + p0[1].toFixed(2) +
                    'A' + r + ' ' + r + ' 0 ' + (frac > 0.5 ? 1 : 0) + ' 1 ' + p1[0].toFixed(2) + ' ' + p1[1].toFixed(2) + 'Z' });
            }
            shape.setAttribute('fill', x.fill);
            shape.setAttribute('stroke', '#ffffff'); shape.setAttribute('stroke-width', '2'); shape.setAttribute('stroke-linejoin', 'round');
            hover(shape, (x.rest ? x.short : x.label) + ': ' + x.n + ' người, ' + fmt(pct(x.n, base)) + '% ' + tipBase);
            svg.appendChild(shape);
            if (frac >= 0.08) {
                var mid = (a0 + a1) / 2, rr = frac >= 0.9999 ? 0 : r * 0.62;
                var t = svgEl('text', { x: (cx + rr * Math.cos(mid)).toFixed(1), y: (cy + rr * Math.sin(mid)).toFixed(1), fill: x.ink,
                    'text-anchor': 'middle', 'dominant-baseline': 'central', class: 'ct-pie-val' });
                t.textContent = valText(x.n, base);
                labelsLayer.push(t);
            }
            a0 = a1;
        });
        labelsLayer.forEach(function (t) { svg.appendChild(t); });
        wrap.appendChild(svg);
        var lg = el('ul', { class: 'ct-legend' });
        items.forEach(function (x) {
            var li = el('li');
            var sw = el('span', { class: 'sw' }); sw.style.background = x.fill;
            li.appendChild(sw);
            li.appendChild(el('span', { class: 'nm' + (x.legacy ? ' legacy' : '') }, x.short || shortLabel(x.label)));
            li.appendChild(el('span', { class: 'v' }, valText(x.n, base)));
            hover(li, (x.rest ? x.short : x.label) + ': ' + x.n + ' người, ' + fmt(pct(x.n, base)) + '% ' + tipBase);
            lg.appendChild(li);
        });
        wrap.appendChild(lg);
        c.appendChild(wrap);
        if (restParts.length) note(c, 'Các lựa chọn còn lại gồm: ' + restParts.map(function (x) { return shortLabel(x.label) + ' (' + x.n + ')'; }).join('; ') + '.');
        if (zeros.length && zeros.length <= 12) note(c, 'Không ai chọn: ' + zeros.map(function (x) { return shortLabel(x.label); }).join('; ') + '.');
        else if (zeros.length) note(c, zeros.length + ' lựa chọn không ai chọn.');
    }
    function note(c, text) { c.appendChild(el('div', { class: 'ct-small' }, text)); }
    function otherList(c, texts) {
        var t = Object.keys(texts);
        if (!t.length) return;
        t.sort(function (a, b) { return texts[b] - texts[a]; });
        c.appendChild(el('div', { class: 'ct-small' }, 'Ghi rõ ở lựa chọn Khác: ' + t.map(function (k) { return k + (texts[k] > 1 ? ' (' + texts[k] + ')' : ''); }).join('; ')));
    }
    function empty(c) { c.appendChild(el('div', { class: 'ct-muted' }, 'Chưa có câu trả lời.')); }

    // ---------------------------------------------------------------- survey screen
    function hiddenQs(code) { return store('ct-hideq:' + code) || []; }
    function renderSurvey(d) {
        var s = d.survey;
        var sub = el('span');
        sub.appendChild(statusChip(s.status));
        sub.appendChild(document.createTextNode(' ' + [s.cls, s.term, 'mã ' + s.code].filter(Boolean).join(' · ')));
        setTitle(s.name, sub);
        var view = $('#ct-view'); view.textContent = '';
        view.appendChild(surveyTabs(s.code, 'stats'));

        // Toolbar (hidden while presenting)
        var bar = el('div', { class: 'ct-toolbar ct-hide-present' });
        bar.appendChild(openToggle(s, function () { load(true); }));
        bar.appendChild(btn('Mã QR', '', 'fa-qrcode', function () { qrFull(s.name, surveyLink(d.baseUrl, s.code), s.code); }));
        var fSel = el('select', { 'aria-label': 'Lọc theo câu hỏi' });
        fSel.appendChild(el('option', { value: '' }, 'Không lọc'));
        d.fields.forEach(function (f, i) { if (f.type === TY.CHOICE || f.type === TY.MULTI) fSel.appendChild(el('option', { value: String(i) }, 'Lọc: ' + f.vi)); });
        fSel.value = A.flt.fi;
        var vSel = el('select', { 'aria-label': 'Giá trị lọc' });
        if (A.flt.fi !== '' && d.fields[Number(A.flt.fi)]) {
            var ff = d.fields[Number(A.flt.fi)];
            choiceCats(ff, d.rows.map(function (r) { return r[Number(A.flt.fi)]; })).list.forEach(function (c) {
                if (c.n) vSel.appendChild(el('option', { value: c.label }, (ff.type === TY.MULTI ? 'Có chọn ' : '') + shortLabel(c.label) + ' (' + c.n + ')'));
            });
            if (!A.flt.fv && vSel.options.length) A.flt.fv = vSel.options[0].value;
            vSel.value = A.flt.fv;
        } else vSel.hidden = true;
        fSel.addEventListener('change', function () { A.flt = { fi: fSel.value, fv: '' }; renderSurvey(d); });
        vSel.addEventListener('change', function () { A.flt.fv = vSel.value; renderSurvey(d); });
        bar.appendChild(fSel); bar.appendChild(vSel);
        bar.appendChild(seg([['chart', 'Biểu đồ'], ['table', 'Bảng']], 'view', d));
        bar.appendChild(seg([['pct', '%'], ['n', 'Số lượng']], 'unit', d));
        bar.appendChild(seg([['opt', 'Thứ tự lựa chọn'], ['count', 'Theo số lượng']], 'order', d));
        view.appendChild(bar);

        var hidden = hiddenQs(s.code);
        if (hidden.length) {
            var hb = el('div', { class: 'ct-hiddenbar ct-hide-present' });
            hb.appendChild(icon('fa-eye-slash'));
            hb.appendChild(document.createTextNode('Đang ẩn ' + hidden.length + ' câu khi trình chiếu.'));
            hb.appendChild(btn('Hiện lại tất cả', 'sm', null, function () { store('ct-hideq:' + s.code, []); renderSurvey(d); }));
            view.appendChild(hb);
        }

        var rows = filteredRows(d), N = rows.length;
        var filtered = A.flt.fi !== '' && A.flt.fv !== '';
        var tiles = el('div', { class: 'ct-tiles' });
        tiles.appendChild(tile('Phản hồi hợp lệ', fmt(d.rows.length, 0), d.excluded ? d.excluded + ' phản hồi bị bỏ tích Hiệu lực' : ''));
        tiles.appendChild(tile(filtered ? 'Đang xem sau khi lọc' : 'Đang xem', fmt(N, 0), filtered ? shortLabel(A.flt.fv) : 'toàn bộ phản hồi'));
        var visible = d.fields.map(function (f, i) { return i; }).filter(function (i) { return hidden.indexOf(d.fields[i].code) < 0; });
        var rates = visible.map(function (i) { return N ? rows.filter(function (r) { return isAnswered(d.fields[i], r[i]); }).length / N : 0; });
        var avg = rates.length ? rates.reduce(function (a, b) { return a + b; }, 0) / rates.length : 0;
        tiles.appendChild(tile('Tỷ lệ trả lời trung bình', fmt(avg * 100, 0) + '%', visible.length + ' câu đang hiện'));
        tiles.appendChild(tile('Phản hồi gần nhất', d.last ? d.last.slice(11) || d.last : 'chưa có', d.last ? d.last.slice(0, 10) : ''));
        view.appendChild(tiles);

        var cards = el('div', { class: 'ct-cards' });
        if (!N) cards.appendChild(el('div', { class: 'ct-note' }, 'Chưa có phản hồi nào' + (filtered ? ' khớp bộ lọc.' : '.')));
        else d.fields.forEach(function (f, i) {
            if (hidden.indexOf(f.code) >= 0) return;
            var values = rows.map(function (r) { return r[i]; });
            var answered = values.filter(function (v) { return isAnswered(f, v); }).length;
            var c = card((i + 1) + '. ' + f.vi, answered + '/' + N + ' trả lời', f.type === TY.GRID);
            var hide = el('button', { type: 'button', class: 'ct-hide ct-hide-present', title: 'Ẩn câu này khi trình chiếu', 'aria-label': 'Ẩn câu ' + (i + 1) });
            hide.appendChild(icon('fa-eye-slash'));
            hide.addEventListener('click', function () { var h = hiddenQs(s.code); h.push(f.code); store('ct-hideq:' + s.code, h); renderSurvey(d); });
            c.querySelector('.ct-hd').appendChild(hide);
            var ctx = { scope: s.code, key: f.code, table: A.opts.view === 'table', redraw: function () { renderSurvey(d); } };
            if (f.type === TY.CHOICE) renderChoice(c, f, values, ctx);
            else if (f.type === TY.MULTI) renderMulti(c, f, values, ctx);
            else if (f.type === TY.SCALE) renderScale(c, f, values, ctx);
            else if (f.type === TY.GRID) renderGrid(c, f, values);
            else if (f.type === TY.NUMBER) renderNumber(c, values);
            else if (f.type === TY.PARA) renderParagraph(c, values);
            else renderText(c, values);
            cards.appendChild(c);
        });
        view.appendChild(cards);
        if (d.fields.some(function (f) { return f.type === TY.CHOICE; }) && d.fields.length > 1) view.appendChild(crosstabPanel(d, rows));
    }
    function seg(items, key, d) {
        var s = el('div', { class: 'ct-seg', role: 'group' });
        items.forEach(function (it) {
            var b = el('button', { type: 'button', class: A.opts[key] === it[0] ? 'on' : '' }, it[1]);
            b.addEventListener('click', function () { A.opts[key] = it[0]; renderSurvey(d); });
            s.appendChild(b);
        });
        return s;
    }
    function renderChoice(c, f, values, ctx) {
        var r = choiceCats(f, values), base = r.answered;
        if (!base) return empty(c);
        var kind = chartKind(c, ctx, ['bar', 'col', 'pie'], r.list.length >= 2 && r.list.length <= PIE_MAX ? 'pie' : 'bar');
        if (A.opts.view === 'table') {
            c.appendChild(table(['Lựa chọn', 'Số lượng', 'Phần trăm'],
                r.list.map(function (x) { return [x.label + (x.legacy ? ' (không còn trong danh sách)' : ''), fmt(x.n, 0), fmt(pct(x.n, base)) + '%']; })
                    .concat([['Tổng số người trả lời', fmt(base, 0), '100%']]), 1));
        } else {
            var hid = drawCats(c, kind, r.list, base, 'trong ' + base + ' người trả lời');
            note(c, 'Phần trăm tính trên ' + base + ' người trả lời câu này.' + (hid ? ' Ẩn ' + hid + ' lựa chọn không ai chọn.' : ''));
        }
        otherList(c, r.texts);
    }
    function renderMulti(c, f, values, ctx) {
        var r = choiceCats(f, values), base = r.answered;
        if (!base) return empty(c);
        var kind = chartKind(c, ctx, ['bar', 'col'], 'bar');
        if (A.opts.view === 'table') {
            c.appendChild(table(['Lựa chọn', 'Số người chọn', '% người trả lời'],
                r.list.map(function (x) { return [x.label + (x.legacy ? ' (không còn trong danh sách)' : ''), fmt(x.n, 0), fmt(pct(x.n, base)) + '%']; }), 1));
        } else {
            drawCats(c, kind, r.list, base, 'trong ' + base + ' người trả lời');
        }
        var per = values.filter(function (v) { return v && v.length; }).map(function (v) { return v.length; });
        note(c, 'Mỗi người chọn được nhiều đáp án nên tổng phần trăm có thể vượt 100%. Trung bình mỗi người chọn ' +
            fmt(per.reduce(function (a, b) { return a + b; }, 0) / per.length) + ' đáp án.');
        otherList(c, r.texts);
    }
    function scalePoints(f) { var pts = []; for (var v = f.scale.min; v <= f.scale.max; v++) pts.push(v); return pts; }
    function pointLabel(f, v) {
        return String(v) + (v === f.scale.min && f.scale.low ? ' · ' + f.scale.low : v === f.scale.max && f.scale.high ? ' · ' + f.scale.high : '');
    }
    function renderScale(c, f, values, ctx) {
        var xs = values.filter(function (v) { return typeof v === 'number'; });
        var s = describe(xs);
        if (!s) return empty(c);
        var pts = scalePoints(f);
        var list = pts.map(function (v, i) { return { label: pointLabel(f, v), short: pointLabel(f, v), n: xs.filter(function (x) { return x === v; }).length, idx: i }; });
        var kind = chartKind(c, ctx, RAMPS[pts.length] ? ['bar', 'col', 'pie'] : ['bar', 'col'], 'col');
        if (A.opts.view === 'table') c.appendChild(table(['Mức', 'Số lượng', 'Phần trăm'], list.map(function (x) { return [x.label, fmt(x.n, 0), fmt(pct(x.n, s.n)) + '%']; }), 1));
        else if (kind === 'pie') pieChart(c, list, s.n, 'trong ' + s.n + ' người trả lời', { points: pts.length });
        else drawCats(c, kind, list, s.n, 'trong ' + s.n + ' người trả lời');
        c.appendChild(el('div', { class: 'ct-desc' }, 'Trung bình ' + fmt(s.mean, 2) + ' · Độ lệch chuẩn ' + fmt(s.sd, 2) + ' · Trung vị ' + fmt(s.median, 1) +
            ' trên thang ' + f.scale.min + ' đến ' + f.scale.max));
    }
    function renderGrid(c, f, values) {
        var pts = scalePoints(f);
        var items = f.rows.map(function (row, i) {
            var xs = values.map(function (v) { return v ? v[i] : null; }).filter(function (x) { return typeof x === 'number'; });
            return { row: row, s: describe(xs), dist: pts.map(function (p) { return xs.filter(function (x) { return x === p; }).length; }) };
        });
        if (!items.some(function (it) { return it.s; })) return empty(c);
        var maxShare = 0;
        items.forEach(function (it) { if (it.s) it.dist.forEach(function (k) { maxShare = Math.max(maxShare, k / it.s.n); }); });
        var t = el('table', { class: 'ct-xt' }), thead = el('thead'), hr = el('tr');
        hr.appendChild(el('th', null, 'Mệnh đề'));
        ['n', 'TB', 'ĐLC'].forEach(function (h) { hr.appendChild(el('th', { class: 'n' }, h)); });
        pts.forEach(function (p) { hr.appendChild(el('th', { class: 'n', title: pointLabel(f, p) }, String(p))); });
        thead.appendChild(hr); t.appendChild(thead);
        var tb = el('tbody');
        items.forEach(function (it) {
            var tr = el('tr');
            tr.appendChild(el('td', null, it.row));
            tr.appendChild(el('td', { class: 'n' }, it.s ? String(it.s.n) : '0'));
            tr.appendChild(el('td', { class: 'n' }, it.s ? fmt(it.s.mean, 2) : ''));
            tr.appendChild(el('td', { class: 'n' }, it.s ? fmt(it.s.sd, 2) : ''));
            it.dist.forEach(function (k, j) {
                var share = it.s ? k / it.s.n : 0;
                var sh = A.opts.view === 'table' ? { bg: 'transparent', fg: '#1d2330' } : shade(maxShare ? share / maxShare : 0);
                var td = el('td', { class: 'cell', style: 'background:' + sh.bg + ';color:' + sh.fg }, A.opts.unit === 'pct' ? fmt(share * 100, 0) + '%' : String(k));
                hover(td, it.row + ' · mức ' + pointLabel(f, pts[j]) + ': ' + k + ' người (' + fmt(share * 100) + '%)');
                tr.appendChild(td);
            });
            tb.appendChild(tr);
        });
        t.appendChild(tb);
        var wrapT = el('div', { class: 'ct-scroll-x' }); wrapT.appendChild(t); c.appendChild(wrapT);
        var a = cronbach(values, f.rows.length);
        var ends = [f.scale.low ? f.scale.min + ' = ' + f.scale.low : '', f.scale.high ? f.scale.max + ' = ' + f.scale.high : ''].filter(Boolean).join(', ');
        var alphaText = f.rows.length < 2 ? '' : a.alpha === null
            ? ' Chưa tính được Cronbach\'s α: cần ít nhất 3 người trả lời đủ mọi dòng (hiện có ' + a.n + ').'
            : ' Cronbach\'s α = ' + fmt(a.alpha, 2) + ', tính trên ' + a.n + ' người trả lời đủ ' + f.rows.length + ' dòng.';
        note(c, (ends ? 'Thang: ' + ends + '.' : '') + alphaText + ' TB là trung bình, ĐLC là độ lệch chuẩn.');
    }
    function renderNumber(c, values) {
        var xs = values.filter(function (v) { return typeof v === 'number'; });
        var s = describe(xs);
        if (!s) return empty(c);
        if (A.opts.view === 'table') c.appendChild(table(['Khoảng', 'Số lượng', 'Phần trăm'], histogram(xs).map(function (b) { return [b.long, fmt(b.n, 0), fmt(pct(b.n, s.n)) + '%']; }), 1));
        else histChart(c, xs);
        c.appendChild(el('div', { class: 'ct-desc' }, 'Trung bình ' + fmt(s.mean, 1) + ' · Độ lệch chuẩn ' + fmt(s.sd, 1) + ' · Trung vị ' + fmt(s.median, 1) +
            ' · Tứ phân vị ' + fmt(s.q1, 1) + ' đến ' + fmt(s.q3, 1) + ' · Nhỏ nhất ' + fmt(s.min) + ' · Lớn nhất ' + fmt(s.max)));
    }
    function renderText(c, values) {
        var counts = {}, label = {};
        values.forEach(function (v) { var k = norm(v); if (!k) return; counts[k] = (counts[k] || 0) + 1; if (!label[k]) label[k] = v; });
        var keys = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; });
        if (!keys.length) return empty(c);
        c.appendChild(el('div', { class: 'ct-muted', style: 'margin-bottom:6px' }, keys.length + ' câu trả lời khác nhau' + (keys.length > 12 ? ', hiện 12 câu nhiều nhất' : '') + '.'));
        c.appendChild(table(['Câu trả lời', 'Số lượng'], keys.slice(0, 12).map(function (k) { return [label[k], fmt(counts[k], 0)]; }), 1));
    }
    function renderParagraph(c, values) {
        var list = values.filter(function (v) { return v; }).slice().reverse();
        if (!list.length) return empty(c);
        var box = el('div', { class: 'ct-paras' });
        list.slice(0, 40).forEach(function (v) { box.appendChild(el('div', { class: 'ct-para' }, v)); });
        c.appendChild(box);
        note(c, list.length > 40 ? 'Hiện 40 câu mới nhất trong ' + list.length + ' câu.' : list.length + ' câu trả lời, mới nhất ở trên.');
    }

    // ---------------------------------------------------------------- crosstab
    function crosstabPanel(d, rows) {
        var p = panel('Bảng chéo hai câu hỏi');
        var ctl = el('div', { class: 'ct-toolbar ct-hide-present' });
        var r = el('select', { 'aria-label': 'Câu hỏi cho hàng' }), c = el('select', { 'aria-label': 'Câu hỏi cho cột' });
        r.appendChild(el('option', { value: '' }, 'Hàng: chọn câu hỏi'));
        c.appendChild(el('option', { value: '' }, 'Cột: chọn câu hỏi'));
        d.fields.forEach(function (f, i) {
            if (f.type === TY.CHOICE) r.appendChild(el('option', { value: String(i) }, 'Hàng: ' + f.vi));
            if (f.type === TY.CHOICE || f.type === TY.NUMBER || f.type === TY.SCALE) c.appendChild(el('option', { value: String(i) }, 'Cột: ' + f.vi + (f.type === TY.CHOICE ? '' : ' (số)')));
        });
        r.value = A.xt.r; c.value = A.xt.c;
        r.addEventListener('change', function () { A.xt.r = r.value; renderSurvey(d); });
        c.addEventListener('change', function () { A.xt.c = c.value; renderSurvey(d); });
        ctl.appendChild(r); ctl.appendChild(c);
        ctl.appendChild(seg([['n', 'Số lượng'], ['row', '% theo hàng'], ['col', '% theo cột']], 'xtMode', d));
        p.appendChild(ctl);
        var out = el('div');
        p.appendChild(out);
        var ri = A.xt.r, ci = A.xt.c;
        if (ri === '' || ci === '') { out.appendChild(el('div', { class: 'ct-muted' }, 'Chọn câu hỏi cho hàng và cột, ví dụ hàng là năm học, cột là mức tự tin.')); return p; }
        if (ri === ci) { out.appendChild(el('div', { class: 'ct-muted' }, 'Hãy chọn hai câu hỏi khác nhau.')); return p; }
        var fr = d.fields[Number(ri)], fc = d.fields[Number(ci)];
        if (!fr || !fc) return p;
        var rCats = fr.options.slice();
        rows.forEach(function (x) { var k = categorize(fr, x[Number(ri)]); if (k && rCats.indexOf(k.cat) < 0) rCats.push(k.cat); });

        if (fc.type === TY.NUMBER || fc.type === TY.SCALE) {
            var body = [];
            rCats.forEach(function (rc) {
                var xs = rows.filter(function (x) { var k = categorize(fr, x[Number(ri)]); return k && k.cat === rc && typeof x[Number(ci)] === 'number'; })
                    .map(function (x) { return x[Number(ci)]; });
                var s = describe(xs); if (!s) return;
                body.push([shortLabel(rc), fmt(s.n, 0), fmt(s.mean, 2), fmt(s.sd, 2), fmt(s.median, 1), fmt(s.min), fmt(s.max)]);
            });
            if (!body.length) { out.appendChild(el('div', { class: 'ct-muted' }, 'Chưa có dữ liệu cho cặp câu hỏi này.')); return p; }
            out.appendChild(el('div', { class: 'ct-muted', style: 'margin-bottom:6px' }, fc.vi + ' theo từng nhóm ' + fr.vi + '.'));
            out.appendChild(table([fr.vi, 'Số người', 'Trung bình', 'Độ lệch chuẩn', 'Trung vị', 'Nhỏ nhất', 'Lớn nhất'], body, 1));
            return p;
        }
        var cCats = fc.options.slice();
        rows.forEach(function (x) { var k = categorize(fc, x[Number(ci)]); if (k && cCats.indexOf(k.cat) < 0) cCats.push(k.cat); });
        var M = rCats.map(function () { return cCats.map(function () { return 0; }); });
        rows.forEach(function (x) {
            var a = categorize(fr, x[Number(ri)]), b = categorize(fc, x[Number(ci)]);
            if (!a || !b) return;
            M[rCats.indexOf(a.cat)][cCats.indexOf(b.cat)]++;
        });
        var keepR = rCats.map(function (_, i) { return M[i].some(function (v) { return v > 0; }); });
        var keepC = cCats.map(function (_, j) { return M.some(function (row) { return row[j] > 0; }); });
        var R = rCats.filter(function (_, i) { return keepR[i]; }), C = cCats.filter(function (_, j) { return keepC[j]; });
        var T = M.filter(function (_, i) { return keepR[i]; }).map(function (row) { return row.filter(function (_, j) { return keepC[j]; }); });
        if (!R.length || !C.length) { out.appendChild(el('div', { class: 'ct-muted' }, 'Chưa có người trả lời cả hai câu hỏi.')); return p; }
        var rs = T.map(function (row) { return row.reduce(function (s, v) { return s + v; }, 0); });
        var cs = C.map(function (_, j) { return T.reduce(function (s, row) { return s + row[j]; }, 0); });
        var n = rs.reduce(function (s, v) { return s + v; }, 0);
        var maxCell = Math.max.apply(null, T.map(function (row) { return Math.max.apply(null, row); }));
        var mode = A.opts.xtMode;
        var t = el('table', { class: 'ct-xt' }), thead = el('thead'), hr = el('tr');
        hr.appendChild(el('th', null, shortLabel(fr.vi) + ' \\ ' + shortLabel(fc.vi)));
        C.forEach(function (x) { hr.appendChild(el('th', { class: 'n' }, shortLabel(x))); });
        hr.appendChild(el('th', { class: 'n' }, 'Tổng'));
        thead.appendChild(hr); t.appendChild(thead);
        var tb = el('tbody');
        T.forEach(function (row, i) {
            var tr = el('tr'); tr.appendChild(el('td', null, shortLabel(R[i])));
            row.forEach(function (v, j) {
                var val = mode === 'row' ? pct(v, rs[i]) : mode === 'col' ? pct(v, cs[j]) : v;
                var sh = shade(mode === 'n' ? v / (maxCell || 1) : val / 100);
                var td = el('td', { class: 'cell', style: 'background:' + sh.bg + ';color:' + sh.fg }, mode === 'n' ? String(v) : fmt(val) + '%');
                hover(td, shortLabel(R[i]) + ' × ' + shortLabel(C[j]) + ': ' + v + ' người · ' + fmt(pct(v, rs[i])) + '% của hàng · ' + fmt(pct(v, cs[j])) + '% của cột');
                tr.appendChild(td);
            });
            tr.appendChild(el('td', { class: 'n', style: 'font-weight:600' }, mode === 'col' ? fmt(pct(rs[i], n)) + '%' : (mode === 'row' ? '100%' : String(rs[i]))));
            tb.appendChild(tr);
        });
        var ft = el('tr'); ft.appendChild(el('td', { style: 'font-weight:600' }, 'Tổng'));
        cs.forEach(function (v) { ft.appendChild(el('td', { class: 'n', style: 'font-weight:600' }, mode === 'row' ? fmt(pct(v, n)) + '%' : mode === 'col' ? '100%' : String(v))); });
        ft.appendChild(el('td', { class: 'n', style: 'font-weight:600' }, String(n)));
        tb.appendChild(ft); t.appendChild(tb);
        var scroller = el('div', { style: 'overflow:auto' }); scroller.appendChild(t); out.appendChild(scroller);
        if (R.length < 2 || C.length < 2) { out.appendChild(el('div', { class: 'ct-note', style: 'margin-top:10px' }, 'Cần ít nhất 2 nhóm ở mỗi chiều để kiểm định độc lập.')); return p; }
        var x = chiSquare(T);
        out.appendChild(el('div', { class: 'ct-note', style: 'margin-top:10px' }, 'Kiểm định khi bình phương (chi-square): χ² = ' + fmt(x.chi, 2) + ', bậc tự do = ' + x.df + ', ' + pText(x.p) +
            ', Cramér\'s V = ' + fmt(x.v, 2) + ', n = ' + x.n + '. ' +
            (x.p < 0.05 ? 'Hai câu hỏi có liên hệ ở mức ý nghĩa 5%.' : 'Chưa đủ bằng chứng cho thấy hai câu hỏi liên hệ với nhau ở mức ý nghĩa 5%.')));
        if (x.lowShare > 0.2 || x.tiny) {
            out.appendChild(el('div', { class: 'ct-warnbox', style: 'margin-top:8px' }, Math.round(x.lowShare * 100) + '% số ô có tần số kỳ vọng dưới 5' + (x.tiny ? ', có ô dưới 1' : '') +
                '. Kết quả kiểm định kém tin cậy; nên gộp bớt lựa chọn hoặc dùng kiểm định chính xác Fisher.'));
        }
        return p;
    }

    // ---------------------------------------------------------------- settings
    // ---------------------------------------------------------------- management: shared pieces
    var GUIDE_URL = 'https://claude.ai/artifact/LQ6aGhBVyPnQULkCik73FH';
    var TYPE_LABEL = {};
    TYPE_LABEL[TY.CHOICE] = 'Trắc nghiệm, chọn một';
    TYPE_LABEL[TY.MULTI] = 'Hộp kiểm, chọn nhiều';
    TYPE_LABEL[TY.SCALE] = 'Thang điểm';
    TYPE_LABEL[TY.GRID] = 'Lưới thang điểm (nhiều mệnh đề)';
    TYPE_LABEL[TY.TEXT] = 'Trả lời ngắn';
    TYPE_LABEL[TY.PARA] = 'Đoạn văn';
    TYPE_LABEL[TY.NUMBER] = 'Số';
    TYPE_LABEL[TY.SECTION] = 'Tiêu đề phần';
    var EDITABLE_TYPES = [TY.CHOICE, TY.MULTI, TY.SCALE, TY.GRID, TY.TEXT, TY.PARA, TY.NUMBER, TY.SECTION];
    function typeLabel(t) { return TYPE_LABEL[t] || TYPE_LABEL[TY.TEXT]; }

    function call(fn, args) { return api('call', { fn: fn, args: args || [] }); }
    function toast(msg, kind) {
        if (!A.root) return;
        var t = el('div', { class: 'ct-toast' + (kind ? ' ' + kind : ''), role: 'status' }, msg);
        A.root.appendChild(t);
        setTimeout(function () { t.classList.add('out'); setTimeout(function () { t.remove(); }, 400); }, kind === 'err' ? 6000 : 3500);
    }
    /** A toast with one action button that stays for ms. */
    function toastAction(msg, label, onAct, ms) {
        if (!A.root) return;
        var t = el('div', { class: 'ct-toast ok act', role: 'status' });
        t.appendChild(el('span', null, msg));
        var b = el('button', { type: 'button' }, label);
        var done = false, close = function () { t.classList.add('out'); setTimeout(function () { t.remove(); }, 400); };
        b.addEventListener('click', function () { if (done) return; done = true; close(); onAct(); });
        t.appendChild(b);
        A.root.appendChild(t);
        setTimeout(function () { if (!done) close(); }, ms || 15000);
    }
    function fail(e) { toast((e && e.message) || 'Có lỗi xảy ra.', 'err'); }
    function busy(b, on, text) {
        if (!b) return;
        if (on) { b.dataset.html = b.innerHTML; b.disabled = true; if (text) b.textContent = text; }
        else { b.disabled = false; if (b.dataset.html) b.innerHTML = b.dataset.html; }
    }
    function ensureKs(force) {
        if (A.ks && !force) return Promise.resolve(A.ks);
        return call('ksInit').then(function (st) { A.ks = st; return st; });
    }
    function setKs(st) { if (st && st.library) A.ks = st; return st; }
    function libByCode() { var m = {}; ((A.ks && A.ks.library) || []).forEach(function (f) { m[f.code] = f; }); return m; }
    function surveyMeta(code) { return ((A.ov && A.ov.surveys) || []).filter(function (s) { return s.code === code; })[0] || null; }
    function input(attrs, value) { var i = el('input', Object.assign({ class: 'ct-input' }, attrs || {})); if (value !== undefined && value !== null) i.value = value; return i; }
    function field(label, control, hint) {
        var w = el('label', { class: 'ct-field' });
        w.appendChild(el('span', { class: 'ct-label' }, label));
        w.appendChild(control);
        if (hint) w.appendChild(el('span', { class: 'ct-hint' }, hint));
        return w;
    }
    function selectOf(options, value, attrs) {
        var s = el('select', Object.assign({ class: 'ct-input' }, attrs || {}));
        options.forEach(function (o) { var opt = el('option', { value: o[0] }, o[1]); s.appendChild(opt); });
        if (value !== undefined) s.value = value;
        return s;
    }
    function modal(title, nodes, actions, wide) {
        var wrap = el('div', { class: 'ct-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title });
        var box = el('div', { class: 'ct-modal-box' + (wide ? ' wide' : '') });
        box.appendChild(el('h2', null, title));
        nodes.forEach(function (n) { if (n) box.appendChild(n); });
        var row = el('div', { class: 'ct-modal-actions' });
        actions.forEach(function (a) { row.appendChild(a); });
        box.appendChild(row);
        wrap.appendChild(box);
        var m = { el: wrap, box: box, close: function () { wrap.remove(); } };
        wrap.addEventListener('mousedown', function (e) { if (e.target === wrap) m.close(); });
        A.root.appendChild(wrap);
        return m;
    }
    /** Destructive actions: the person types the survey code or class name to enable the button. */
    function confirmTyped(title, text, expect, label, onOk, okLabel) {
        var inp = input({ type: 'text', autocomplete: 'off', 'aria-label': label });
        var ok = btn(okLabel || 'Xóa vĩnh viễn', 'dangerfill', 'fa-trash');
        ok.disabled = true;
        var m = modal(title, [el('p', { class: 'ct-modal-text' }, text), field(label, inp)], [btn('Hủy', '', null, function () { m.close(); }), ok]);
        inp.addEventListener('input', function () { ok.disabled = norm(inp.value) !== norm(expect); });
        ok.addEventListener('click', function () { var v = inp.value; m.close(); onOk(v); });
        setTimeout(function () { inp.focus(); }, 30);
    }
    function confirmPlain(title, text, okLabel, onOk) {
        var ok = btn(okLabel, 'dangerfill', 'fa-trash');
        var m = modal(title, [el('p', { class: 'ct-modal-text' }, text)], [btn('Hủy', '', null, function () { m.close(); }), ok]);
        ok.addEventListener('click', function () { m.close(); onOk(); });
    }
    function afterChange(msg) {
        toast(msg, 'ok');
        return loadOverview(true).catch(function () { return null; });
    }

    // ---------------------------------------------------------------- surveys: tabs and actions
    function surveySub(s) {
        var sub = el('span');
        if (!s) return sub;
        sub.appendChild(statusChip(s.status));
        sub.appendChild(document.createTextNode(' ' + [s.cls, s.term, 'mã ' + s.code].filter(Boolean).join(' · ')));
        return sub;
    }
    function surveyTabs(code, tab) {
        var bar = el('div', { class: 'ct-tabs ct-hide-present', role: 'tablist' });
        [['stats', 'Thống kê', 'fa-chart-column'], ['responses', 'Phản hồi', 'fa-table-list'], ['edit', 'Soạn câu hỏi', 'fa-pen-to-square']].forEach(function (t) {
            var b = btn(t[1], 'tab' + (tab === t[0] ? ' on' : ''), t[2], function () { go(surveyHash(code) + (t[0] === 'stats' ? '' : '/' + t[0])); });
            b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', tab === t[0] ? 'true' : 'false');
            bar.appendChild(b);
        });
        var right = el('div', { class: 'ct-actions' });
        var dup = btn('Nhân bản', '', 'fa-copy');
        dup.addEventListener('click', function () { duplicateSurvey(code, dup); });
        right.appendChild(dup);
        right.appendChild(btn('Xóa khảo sát', 'danger', 'fa-trash', function () { deleteSurvey(code); }));
        bar.appendChild(right);
        return bar;
    }
    function duplicateSurvey(code, b) {
        busy(b, true, 'Đang nhân bản…');
        call('ksDuplicateSurvey', [code]).then(function (st) {
            setKs(st); A.draft = null;
            return afterChange('Đã tạo bản sao, đang Đóng và chưa có phản hồi. Sửa tên rồi bấm Lưu.').then(function () { go(surveyHash(st.saved) + '/edit'); });
        }).catch(fail).then(function () { busy(b, false); });
    }
    function deleteSurvey(code) {
        var s = surveyMeta(code) || { code: code, name: code, responses: 0 };
        var done = function (st) { setKs(st); A.draft = null; afterChange('Đã xóa khảo sát ' + s.name + '.').then(function () { go('#/'); }); };
        if (s.responses > 0) {
            confirmTyped('Xóa khảo sát kèm ' + s.responses + ' phản hồi?',
                'Đợt "' + s.name + '", sheet trả lời KS ' + s.code + ' và sheet thống kê TK ' + s.code + ' sẽ bị xóa. Link khảo sát sẽ báo không tìm thấy. Câu hỏi trong thư viện vẫn giữ.',
                s.code, 'Gõ mã khảo sát ' + s.code + ' để xác nhận', function (typed) { call('ksDeleteSurvey', [s.code, typed]).then(done, fail); });
        } else {
            confirmPlain('Xóa khảo sát "' + s.name + '"?', 'Đợt này chưa có phản hồi. Câu hỏi trong thư viện vẫn giữ.', 'Xóa khảo sát', function () { call('ksDeleteSurvey', [s.code, '']).then(done, fail); });
        }
    }

    // ---------------------------------------------------------------- surveys: responses tab
    function renderResponses(code, d) {
        var s = surveyMeta(code) || d.survey;
        setTitle(s.name, surveySub(s));
        var view = $('#ct-view'); view.textContent = '';
        view.appendChild(surveyTabs(code, 'responses'));
        A.picked = A.picked && A.picked.code === code ? A.picked : { code: code, keys: {} };
        var picked = A.picked.keys;
        var invalid = d.rows.filter(function (r) { return !r.valid; }).length;
        var bar = el('div', { class: 'ct-toolbar' });
        bar.appendChild(el('span', { class: 'ct-muted' }, d.rows.length + ' phản hồi' + (invalid ? ', ' + invalid + ' đã bỏ tích Hiệu lực' : '')));
        var right = el('div', { class: 'ct-actions' });
        var delSel = btn('Xóa phản hồi đã chọn', '', 'fa-trash');
        var delAll = btn('Xóa tất cả phản hồi', 'danger', 'fa-trash-can');
        right.appendChild(delSel); right.appendChild(delAll);
        bar.appendChild(right);
        view.appendChild(bar);
        if (!d.rows.length) {
            view.appendChild(el('div', { class: 'ct-note' }, 'Đợt này chưa có phản hồi. Bấm Mã QR ở thẻ Thống kê để học viên quét.'));
            delSel.hidden = true; delAll.hidden = true;
            return;
        }
        var armed = null;
        function syncSel() {
            var n = Object.keys(picked).length;
            if (armed) { clearTimeout(armed); armed = null; }
            delSel.disabled = n === 0;
            delSel.className = 'ct-btn';
            delSel.innerHTML = '';
            delSel.appendChild(icon('fa-trash'));
            delSel.appendChild(document.createTextNode(n ? 'Xóa ' + n + ' phản hồi đã chọn' : 'Xóa phản hồi đã chọn'));
        }
        delSel.addEventListener('click', function () {
            var keys = Object.keys(picked);
            if (!keys.length) return;
            if (!armed) {
                delSel.className = 'ct-btn dangerfill';
                delSel.textContent = 'Bấm lần nữa để xóa vĩnh viễn ' + keys.length + ' phản hồi';
                armed = setTimeout(syncSel, 5000);
                return;
            }
            clearTimeout(armed); armed = null;
            busy(delSel, true, 'Đang xóa…');
            call('ksDeleteResponses', [code, keys]).then(function (st) {
                setKs(st); A.picked = null;
                afterChange('Đã xóa ' + st.removed + ' phản hồi.').then(function () { load(true); });
            }).catch(function (e) { busy(delSel, false); fail(e); });
        });
        delAll.addEventListener('click', function () {
            confirmTyped('Xóa tất cả ' + d.rows.length + ' phản hồi?',
                'Mọi câu trả lời của đợt "' + s.name + '" và sheet thống kê TK ' + code + ' sẽ bị xóa. Đợt khảo sát, câu hỏi và link vẫn giữ để thu lại từ đầu.',
                code, 'Gõ mã khảo sát ' + code + ' để xác nhận', function (typed) {
                    call('ksClearResponses', [code, typed]).then(function (st) {
                        setKs(st); A.picked = null;
                        afterChange('Đã xóa ' + st.removed + ' phản hồi. Đợt khảo sát và link vẫn giữ.').then(function () { load(true); });
                    }, fail);
                });
        });

        var wrap = el('div', { class: 'ct-scroll' });
        var t = el('table', { class: 'ct-resp' }), thead = el('thead'), hr = el('tr');
        var all = el('input', { type: 'checkbox', 'aria-label': 'Chọn tất cả phản hồi' });
        all.checked = d.rows.every(function (r) { return picked[r.key]; });
        all.addEventListener('change', function () {
            d.rows.forEach(function (r) { if (all.checked) picked[r.key] = true; else delete picked[r.key]; });
            t.querySelectorAll('tbody input[type=checkbox]').forEach(function (cb) { cb.checked = all.checked; cb.closest('tr').classList.toggle('picked', all.checked); });
            syncSel();
        });
        var th0 = el('th'); th0.appendChild(all); hr.appendChild(th0);
        hr.appendChild(el('th', { class: 'ct-nowrap' }, 'Thời điểm'));
        hr.appendChild(el('th', null, 'Hiệu lực'));
        d.columns.forEach(function (c) { hr.appendChild(el('th', { title: c }, c.length > 40 ? c.slice(0, 39) + '…' : c)); });
        thead.appendChild(hr); t.appendChild(thead);
        var tb = el('tbody');
        d.rows.forEach(function (r) {
            var tr = el('tr', { class: (picked[r.key] ? 'picked' : '') + (r.valid ? '' : ' invalid') });
            var cb = el('input', { type: 'checkbox', 'aria-label': 'Chọn phản hồi lúc ' + r.time });
            cb.checked = !!picked[r.key];
            cb.addEventListener('change', function () {
                if (cb.checked) picked[r.key] = true; else delete picked[r.key];
                tr.classList.toggle('picked', cb.checked);
                all.checked = d.rows.every(function (x) { return picked[x.key]; });
                syncSel();
            });
            var td0 = el('td'); td0.appendChild(cb); tr.appendChild(td0);
            tr.appendChild(el('td', { class: 'ct-nowrap' }, r.time));
            tr.appendChild(el('td', null, r.valid ? 'Có' : 'Không'));
            r.cells.forEach(function (v) { tr.appendChild(el('td', { title: v }, v.length > 80 ? v.slice(0, 79) + '…' : v)); });
            tb.appendChild(tr);
        });
        t.appendChild(tb); wrap.appendChild(t);
        view.appendChild(wrap);
        view.appendChild(el('div', { class: 'ct-small' }, 'Phản hồi mới nhất ở trên. Xóa là vĩnh viễn; nếu xóa nhầm, mở bảng tính > Tệp > Lịch sử phiên bản để lấy lại bản trước.'));
        syncSel();
    }

    // ---------------------------------------------------------------- surveys: editor tab
    function renderEditor(code) {
        var lib = libByCode();
        var s = code === 'new' ? null : (A.ks.surveys.filter(function (x) { return x.code === code; })[0] || null);
        if (code !== 'new' && !s) { showError(new Error('Không tìm thấy khảo sát ' + code + '.')); return; }
        var key = s ? s.code : 'new';
        if (!A.draft || A.draft.key !== key) {
            A.draft = s ? { key: key, code: s.code, name: s.name, cls: s.cls, term: s.term, status: s.status, intro: s.intro,
                            questions: s.questions.map(function (q) { return { code: q.code, req: q.req }; }) }
                        : { key: 'new', code: '', name: '', cls: '', term: '', status: 'Mở', intro: '', questions: [] };
        }
        var d = A.draft;
        setTitle(s ? s.name : 'Khảo sát mới', s ? surveySub(surveyMeta(s.code) || s) : 'Chưa lưu');
        var view = $('#ct-view'); view.textContent = '';
        if (s) view.appendChild(surveyTabs(s.code, 'edit'));

        // General
        var p1 = panel('Thông tin chung');
        var grid = el('div', { class: 'ct-grid2' });
        var name = input({ type: 'text', maxlength: '120', placeholder: 'Ví dụ: Khảo sát đầu kỳ' }, d.name);
        name.addEventListener('input', function () { d.name = name.value; });
        var classes = ((A.ov && A.ov.classes) || []);
        var clsOpts = [['', 'Không gắn lớp']].concat(classes.map(function (c) { return [c.cls + '\u0001' + c.term, c.cls + (c.term ? ' · ' + c.term : '')]; }));
        var curCls = d.cls ? d.cls + '\u0001' + d.term : '';
        if (curCls && !clsOpts.some(function (o) { return o[0] === curCls; })) clsOpts.push([curCls, d.cls + (d.term ? ' · ' + d.term : '') + ' (không có trong Cấu hình)']);
        var cls = selectOf(clsOpts, curCls);
        cls.addEventListener('change', function () { var p = cls.value.split('\u0001'); d.cls = p[0] || ''; d.term = p[1] || ''; });
        var status = selectOf([['Mở', 'Mở, học viên điền được'], ['Đóng', 'Đóng, form báo đã đóng']], d.status);
        status.addEventListener('change', function () { d.status = status.value; });
        var intro = el('textarea', { class: 'ct-input', rows: '2', maxlength: '500', placeholder: 'Một hai câu giải thích mục đích, hiện ở đầu form' });
        intro.value = d.intro || '';
        intro.addEventListener('input', function () { d.intro = intro.value; });
        grid.appendChild(field('Tên khảo sát', name));
        grid.appendChild(field('Lớp', cls, 'Thêm lớp mới ở mục Lớp học, thanh bên trái'));
        grid.appendChild(field('Trạng thái', status));
        grid.appendChild(field('Lời giới thiệu', intro));
        p1.appendChild(grid);
        view.appendChild(p1);

        // Questions
        var p2 = panel('Câu hỏi', [
            btn('Câu hỏi mới', 'primary', 'fa-plus', function () { fieldModal(null, true, TY.CHOICE); }),
            btn('Tiêu đề phần', '', 'fa-heading', function () { fieldModal(null, true, TY.SECTION); })
        ]);
        var t = el('table', { class: 'ct-qtable' }), tb = el('tbody');
        var n = 0;
        if (!d.questions.length) {
            var tr0 = el('tr'); tr0.appendChild(el('td', { colspan: '5', class: 'ct-muted' }, 'Chưa có câu hỏi. Bấm "Câu hỏi mới", hoặc lấy câu có sẵn từ thư viện ở dưới.'));
            tb.appendChild(tr0);
        }
        d.questions.forEach(function (q, i) {
            var f = lib[q.code] || { code: q.code, vi: q.code + ' (không còn trong thư viện)', type: TY.TEXT, builtin: true, options: [], rows: [] };
            var section = f.type === TY.SECTION;
            var tr = el('tr', { class: section ? 'sec' : '' });
            tr.appendChild(el('td', { class: 'ct-muted ct-nowrap' }, section ? '' : String(++n)));
            var nm = el('td');
            nm.appendChild(el('div', { style: section ? 'font-weight:700' : 'font-weight:600' }, f.vi));
            var extra = f.type === TY.GRID ? (f.rows || []).length + ' dòng' : (f.type === TY.CHOICE || f.type === TY.MULTI) ? (f.options || []).length + ' lựa chọn' : '';
            nm.appendChild(el('div', { class: 'ct-muted', style: 'font-size:12px' }, [typeLabel(f.type), extra].filter(Boolean).join(' · ')));
            tr.appendChild(nm);
            var reqTd = el('td', { class: 'ct-nowrap' });
            if (!section) {
                var lab = el('label', { class: 'ct-check' });
                var cb = el('input', { type: 'checkbox' }); cb.checked = q.req;
                cb.addEventListener('change', function () { q.req = cb.checked; });
                lab.appendChild(cb); lab.appendChild(document.createTextNode(' Bắt buộc'));
                reqTd.appendChild(lab);
            }
            tr.appendChild(reqTd);
            var act = el('td', { class: 'ct-nowrap', style: 'text-align:right' });
            var up = btn('', 'sm', 'fa-arrow-up', function () { move(i, -1); }); up.title = 'Đưa lên'; up.setAttribute('aria-label', 'Đưa lên'); up.disabled = i === 0;
            var dn = btn('', 'sm', 'fa-arrow-down', function () { move(i, 1); }); dn.title = 'Đưa xuống'; dn.setAttribute('aria-label', 'Đưa xuống'); dn.disabled = i === d.questions.length - 1;
            act.appendChild(up); act.appendChild(dn);
            if (!f.builtin && lib[q.code]) act.appendChild(btn('Sửa', 'sm', null, function () { fieldModal(f, false); }));
            act.appendChild(btn('Bỏ', 'sm danger', null, function () { d.questions.splice(i, 1); renderEditor(code); }));
            tr.appendChild(act);
            tb.appendChild(tr);
        });
        t.appendChild(tb); p2.appendChild(t);
        function move(i, dir) {
            var j = i + dir; if (j < 0 || j >= d.questions.length) return;
            var tmp = d.questions[i]; d.questions[i] = d.questions[j]; d.questions[j] = tmp;
            renderEditor(code);
        }
        var used = d.questions.map(function (q) { return q.code; });
        var avail = A.ks.library.filter(function (f) { return used.indexOf(f.code) < 0; });
        var addRow = el('div', { class: 'ct-toolbar', style: 'margin-top:12px' });
        var pick = selectOf([['', avail.length ? 'Lấy câu có sẵn trong thư viện…' : 'Đã dùng hết thư viện']].concat(avail.map(function (f) { return [f.code, f.vi + ' · ' + typeLabel(f.type)]; })), '');
        pick.style.maxWidth = '460px';
        addRow.appendChild(pick);
        addRow.appendChild(btn('Thêm vào khảo sát', '', 'fa-plus', function () {
            if (!pick.value) return;
            d.questions.push({ code: pick.value, req: false });
            renderEditor(code);
        }));
        p2.appendChild(addRow);
        view.appendChild(p2);

        // Link and save
        var save = btn(s ? 'Lưu thay đổi' : 'Tạo khảo sát', 'primary', 'fa-floppy-disk');
        var bar = el('div', { class: 'ct-savebar' });
        if (s) {
            var url = surveyLink(A.ov && A.ov.baseUrl, s.code);
            var linkBox = el('div', { class: 'ct-linkrow' });
            var li = input({ type: 'text', readonly: 'readonly', 'aria-label': 'Link khảo sát' }, url);
            linkBox.appendChild(li);
            linkBox.appendChild(btn('Sao chép', '', 'fa-copy', function () { copyText(url); }));
            linkBox.appendChild(btn('Mã QR', '', 'fa-qrcode', function () { qrFull(s.name, url, s.code); }));
            bar.appendChild(linkBox);
        }
        bar.appendChild(save);
        view.appendChild(bar);
        save.addEventListener('click', function () {
            if (!String(d.name).trim()) { toast('Hãy đặt tên khảo sát.', 'err'); name.focus(); return; }
            var libNow = libByCode();
            if (!d.questions.some(function (q) { return libNow[q.code] && libNow[q.code].type !== TY.SECTION; })) { toast('Hãy thêm ít nhất một câu hỏi.', 'err'); return; }
            busy(save, true, 'Đang lưu…');
            call('ksSaveSurvey', [{ code: d.code, name: d.name, cls: d.cls, term: d.term, status: d.status, intro: d.intro, questions: d.questions }]).then(function (st) {
                setKs(st); A.draft = null;
                var wasNew = !d.code;
                return afterChange(wasNew ? 'Đã tạo khảo sát. Bấm Mã QR để học viên quét.' : 'Đã lưu khảo sát.').then(function () {
                    if (wasNew) go(surveyHash(st.saved) + '/edit'); else renderEditor(st.saved);
                });
            }).catch(function (e) { busy(save, false); fail(e); });
        });
    }
    function copyText(text) {
        var done = function () { toast('Đã sao chép link.', 'ok'); };
        try { navigator.clipboard.writeText(text).then(done, function () { toast('Không sao chép được, hãy chọn link và nhấn Ctrl+C.', 'err'); }); }
        catch (e) { toast('Không sao chép được, hãy chọn link và nhấn Ctrl+C.', 'err'); }
    }

    // ---------------------------------------------------------------- question editor (modal)
    function fieldModal(f, addToDraft, presetType) {
        var type = selectOf(EDITABLE_TYPES.map(function (t) { return [t, typeLabel(t)]; }), f ? f.type : (presetType || TY.CHOICE));
        var vi = input({ type: 'text', maxlength: '200' }, f ? f.vi : '');
        var en = input({ type: 'text', maxlength: '200', placeholder: 'Để trống nếu form chỉ tiếng Việt' }, f ? f.en : '');
        var desc = el('textarea', { class: 'ct-input', rows: '2', maxlength: '300', placeholder: 'Hướng dẫn ngắn hiện dưới câu hỏi' }); desc.value = f ? (f.desc || '') : '';
        var opts = el('textarea', { class: 'ct-input', rows: '5', placeholder: 'Mỗi dòng một lựa chọn' });
        opts.value = f && f.options ? f.options.filter(function (o) { return !isOther(o); }).join('\n') : '';
        var other = el('input', { type: 'checkbox' }); other.checked = !!(f && f.allowOther);
        var otherLab = el('label', { class: 'ct-check' }); otherLab.appendChild(other); otherLab.appendChild(document.createTextNode(' Thêm lựa chọn "Khác" để học viên tự ghi'));
        var smin = selectOf([['0', '0'], ['1', '1']], f && f.scale ? String(f.scale.min) : '1');
        var maxOpts = []; for (var v = 2; v <= 10; v++) maxOpts.push([String(v), String(v)]);
        var smax = selectOf(maxOpts, f && f.scale ? String(f.scale.max) : '5');
        var low = input({ type: 'text', maxlength: '40', placeholder: 'Ví dụ: Rất không đồng ý' }, f && f.scale ? f.scale.low || '' : '');
        var high = input({ type: 'text', maxlength: '40', placeholder: 'Ví dụ: Rất đồng ý' }, f && f.scale ? f.scale.high || '' : '');
        var rows = el('textarea', { class: 'ct-input', rows: '4', placeholder: 'Mỗi dòng một mệnh đề, tối đa 30' }); rows.value = f && f.rows ? f.rows.join('\n') : '';

        var used = f ? ((A.ks && A.ks.surveys) || []).filter(function (s) { return s.questions.some(function (q) { return q.code === f.code; }); }) : [];
        var usage = used.length > 1 ? el('div', { class: 'ct-warnbox' }, 'Câu này đang dùng ở ' + used.length + ' đợt khảo sát: ' + used.map(function (s) { return s.name; }).join(', ') + '. Sửa ở đây sẽ đổi ở tất cả các đợt đó.') : null;
        var viField = field('Câu hỏi (tiếng Việt)', vi);
        var optWrap = el('div'); optWrap.appendChild(field('Các lựa chọn', opts)); optWrap.appendChild(otherLab);
        var scaleWrap = el('div', { class: 'ct-grid4' });
        scaleWrap.appendChild(field('Từ', smin)); scaleWrap.appendChild(field('Đến', smax));
        scaleWrap.appendChild(field('Nhãn đầu thấp', low)); scaleWrap.appendChild(field('Nhãn đầu cao', high));
        var rowsWrap = field('Các mệnh đề', rows);
        function sync() {
            var t = type.value;
            optWrap.hidden = !(t === TY.CHOICE || t === TY.MULTI);
            scaleWrap.hidden = !(t === TY.SCALE || t === TY.GRID);
            rowsWrap.hidden = t !== TY.GRID;
            viField.querySelector('.ct-label').textContent = t === TY.SECTION ? 'Tiêu đề phần (tiếng Việt)' : 'Câu hỏi (tiếng Việt)';
        }
        type.addEventListener('change', sync);
        var ok = btn('Lưu câu hỏi', 'primary', 'fa-floppy-disk');
        var m = modal(f ? 'Sửa câu hỏi' : (presetType === TY.SECTION ? 'Thêm tiêu đề phần' : 'Thêm câu hỏi mới'),
            [usage, field('Kiểu câu hỏi', type), viField, field('Tên tiếng Anh', en), field('Mô tả', desc), optWrap, scaleWrap, rowsWrap],
            [btn('Hủy', '', null, function () { m.close(); }), ok], true);
        sync();
        setTimeout(function () { vi.focus(); }, 30);
        ok.addEventListener('click', function () {
            var lines = function (ta) { return ta.value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean); };
            var t = type.value;
            var def = { code: f ? f.code : null, type: t, vi: vi.value, en: en.value, desc: desc.value, options: lines(opts), allowOther: other.checked,
                        scaleMin: Number(smin.value), scaleMax: Number(smax.value), lowLabel: low.value, highLabel: high.value, rows: lines(rows) };
            if (!def.vi.trim()) { toast(t === TY.SECTION ? 'Hãy nhập tiêu đề phần.' : 'Hãy nhập câu hỏi.', 'err'); return; }
            if ((t === TY.CHOICE || t === TY.MULTI) && def.options.length < 2) { toast('Cần ít nhất 2 lựa chọn.', 'err'); return; }
            if (t === TY.GRID && !def.rows.length) { toast('Lưới thang điểm cần ít nhất 1 dòng mệnh đề.', 'err'); return; }
            busy(ok, true, 'Đang lưu…');
            call('ksSaveField', [def]).then(function (st) {
                setKs(st);
                if (addToDraft && A.draft && !A.draft.questions.some(function (q) { return q.code === st.savedField; })) A.draft.questions.push({ code: st.savedField, req: false });
                m.close();
                toast(addToDraft ? 'Đã thêm câu hỏi. Nhớ bấm Lưu khảo sát.' : 'Đã lưu câu hỏi.', 'ok');
                if (A.cur.name === 'library') renderLibrary(); else if (A.cur.name === 'survey' && A.cur.tab === 'edit') renderEditor(A.cur.code);
            }).catch(function (e) { busy(ok, false); fail(e); });
        });
    }

    // ---------------------------------------------------------------- question library
    function renderLibrary() {
        setTitle('Thư viện câu hỏi', 'Câu hỏi dùng chung cho mọi đợt khảo sát');
        var view = $('#ct-view'); view.textContent = '';
        var p = panel('Câu hỏi trong thư viện', [btn('Câu hỏi mới', 'primary', 'fa-plus', function () { fieldModal(null, false, TY.CHOICE); })]);
        var t = el('table'), th = el('thead'), tr = el('tr');
        ['Câu hỏi', 'Kiểu', 'Chi tiết', 'Nguồn', 'Đang dùng', ''].forEach(function (h, i) { tr.appendChild(el('th', { class: i === 4 ? 'n' : '' }, h)); });
        th.appendChild(tr); t.appendChild(th);
        var tb = el('tbody');
        A.ks.library.forEach(function (f) {
            var used = A.ks.surveys.filter(function (s) { return s.questions.some(function (q) { return q.code === f.code; }); }).length;
            var r = el('tr', { class: f.type === TY.SECTION ? 'sec' : '' });
            var nm = el('td'); nm.appendChild(el('div', { style: 'font-weight:600' }, f.vi)); if (f.en) nm.appendChild(el('div', { class: 'ct-muted', style: 'font-size:12px' }, f.en));
            r.appendChild(nm);
            r.appendChild(el('td', { class: 'ct-nowrap' }, typeLabel(f.type)));
            var detail = '';
            if (f.type === TY.CHOICE || f.type === TY.MULTI) { var o = f.options.map(shortLabel); detail = o.slice(0, 4).join(', ') + (o.length > 4 ? ' và ' + (o.length - 4) + ' lựa chọn khác' : ''); }
            else if (f.type === TY.SCALE || f.type === TY.GRID) detail = (f.type === TY.GRID ? f.rows.length + ' dòng, ' : '') + 'thang ' + f.scale.min + ' đến ' + f.scale.max;
            r.appendChild(el('td', { class: 'ct-muted' }, detail));
            r.appendChild(el('td', { class: 'ct-nowrap' }, f.builtin ? 'Có sẵn' : 'Tự thêm'));
            r.appendChild(el('td', { class: 'n' }, used ? used + ' đợt' : ''));
            var act = el('td', { class: 'ct-nowrap', style: 'text-align:right' });
            if (!f.builtin) {
                act.appendChild(btn('Sửa', 'sm', null, function () { fieldModal(f, false); }));
                if (!used) act.appendChild(btn('Xóa', 'sm danger', null, function () {
                    confirmPlain('Xóa câu hỏi "' + f.vi + '"?', 'Câu này không nằm trong đợt khảo sát nào.', 'Xóa câu hỏi', function () {
                        call('ksDeleteField', [f.code]).then(function (st) { setKs(st); toast('Đã xóa câu hỏi.', 'ok'); renderLibrary(); }, fail);
                    });
                }));
            }
            r.appendChild(act);
            tb.appendChild(r);
        });
        t.appendChild(tb); p.appendChild(t);
        p.appendChild(el('div', { class: 'ct-small' }, 'Câu "Có sẵn" dùng danh sách lựa chọn của phần chia nhóm (sheet Danh mục). Câu đã có người trả lời thì không đổi được kiểu, để dữ liệu cũ không bị đọc sai.'));
        view.appendChild(p);
    }

    // ---------------------------------------------------------------- classes: actions and editor
    // ---------------------------------------------------------------- group formation
    // Same presets and engine as the spreadsheet dialog: the web asks the spreadsheet to form groups,
    // lets the lecturer move people by hand, and saves through adminSaveGroups.
    // The data from adminLoadClass holds emails; the screen shows names only (masked email when no name).
    var PRESETS = [
        { id: 'diverse', name: 'Đa dạng tối đa', w: { func: 3, ind: 3, level: 1, age: 1, edu: 1, org: 3, exp: 1 },
          desc: 'Mỗi nhóm trộn khác chức năng, khác ngành, tránh người cùng công ty, số năm kinh nghiệm trung bình giữa các nhóm gần nhau. Hợp với bài tập tình huống tổng hợp.' },
        { id: 'mixFunc', name: 'Trộn khác chức năng', w: { func: 3, org: 1 },
          desc: 'Ưu tiên mỗi nhóm có đủ góc nhìn chức năng (kinh doanh, tài chính, vận hành...). Hợp với bài lập kế hoạch kinh doanh.' },
        { id: 'mixInd', name: 'Trộn khác ngành', w: { ind: 3, org: 1 },
          desc: 'Ưu tiên mỗi nhóm có người từ nhiều ngành. Hợp với bài so sánh mô hình kinh doanh giữa các ngành.' },
        { id: 'balExp', name: 'Cân bằng kinh nghiệm', w: { exp: 3 },
          desc: 'Mỗi nhóm có cả người nhiều và ít năm kinh nghiệm, các nhóm có mặt bằng kinh nghiệm gần nhau. Hợp khi muốn người đi trước kèm người mới.' },
        { id: 'gatFunc', name: 'Gom cùng chức năng', w: { func: -3 },
          desc: 'Người cùng chức năng làm chung nhóm. Hợp với bài tập cần chuyên môn sâu, ví dụ nhóm tài chính phân tích báo cáo.' },
        { id: 'gatInd', name: 'Gom cùng ngành', w: { ind: -3 },
          desc: 'Người cùng ngành làm chung nhóm. Hợp với bài phân tích ngành hoặc chia sẻ thực tiễn trong ngành.' },
        { id: 'gatLevel', name: 'Gom cùng cấp bậc', w: { level: -3 },
          desc: 'Người cùng cấp bậc làm chung nhóm, ví dụ quản lý cấp cao thảo luận với nhau, tránh ngại phát biểu trước cấp trên.' },
        { id: 'gatExp', name: 'Gom theo số năm kinh nghiệm', w: { exp: -3 },
          desc: 'Người có số năm kinh nghiệm gần nhau làm chung nhóm. Hợp khi bài tập chia theo độ khó.' },
        { id: 'random', name: 'Ngẫu nhiên', w: {},
          desc: 'Chia ngẫu nhiên, chỉ tôn trọng ràng buộc. Hợp với hoạt động khởi động hoặc làm quen.' }
    ];
    var GROUP_CATS = ['func', 'ind', 'level', 'age', 'edu', 'org'];
    function groupHash(c) { return '#/g/' + encodeURIComponent(c.cls) + '/' + encodeURIComponent(c.term); }
    function personLabel(p, i) {
        if (p.name) return p.name;
        if (p.email) return String(p.email).split('@')[0].slice(0, 3) + '…';
        return 'Học viên ' + (i + 1);
    }
    function computeSizes(n, mode, value) {
        value = Math.floor(Number(value));
        if (!(value >= 1) || n < 1) return null;
        if (mode !== 'count' && value < 2) return null;
        var k = mode === 'count' ? value : Math.ceil(n / value);
        k = Math.max(1, Math.min(n, k));
        var base = Math.floor(n / k), extra = n % k, sizes = [];
        for (var g = 0; g < k; g++) sizes.push(base + (g < extra ? 1 : 0));
        return sizes;
    }
    /** Port of groupStats_ in Code.gs, so a manual move updates the figures at once. */
    function groupStatsLocal(byKey, groups, constraints) {
        var where = {}, flagged = {}, violations = [];
        groups.forEach(function (g) { g.keys.forEach(function (k) { where[k] = g.name; }); });
        constraints.forEach(function (c) {
            var ga = where[c.k1], gb = where[c.k2];
            if (!ga || !gb) return;
            var together = norm(c.type) === norm('Chung nhóm');
            if (together ? ga === gb : ga !== gb) return;
            var a = byKey[c.k1], b = byKey[c.k2];
            violations.push(a.label + ' và ' + b.label + ': cần ' + String(c.type).toLowerCase() + ' nhưng đang ở ' + (ga === gb ? ga : ga + ' và ' + gb));
            flagged[ga] = flagged[gb] = true;
        });
        return {
            violations: violations,
            groups: groups.map(function (g) {
                var ps = g.keys.map(function (k) { return byKey[k]; }).filter(Boolean);
                var st = { name: g.name, size: g.keys.length, distinct: {}, blau: {}, exp: null, sameOrg: [], flagged: !!flagged[g.name] };
                GROUP_CATS.forEach(function (c) {
                    var cnt = {}, label = {}, filled = 0;
                    ps.forEach(function (p) { var v = norm(p[c]); if (!v) return; cnt[v] = (cnt[v] || 0) + 1; if (!label[v]) label[v] = p[c]; filled++; });
                    var vals = Object.keys(cnt);
                    st.distinct[c] = vals.length;
                    if (c === 'func' || c === 'ind') st.blau[c] = filled ? round2(1 - vals.reduce(function (s, v) { return s + Math.pow(cnt[v] / filled, 2); }, 0)) : null;
                    if (c === 'org') vals.forEach(function (v) { if (cnt[v] > 1) st.sameOrg.push(label[v] + ' (' + cnt[v] + ')'); });
                });
                var xs = ps.map(function (p) { return p.exp; }).filter(function (v) { return typeof v === 'number'; });
                if (xs.length) st.exp = { mean: round1(xs.reduce(function (s, v) { return s + v; }, 0) / xs.length), min: Math.min.apply(null, xs), max: Math.max.apply(null, xs) };
                return st;
            })
        };
    }
    function round2(v) { return Math.round(v * 100) / 100; }
    function loadGroups(r, silent) {
        var view = $('#ct-view');
        var key = r.cls + '\u0001' + r.term;
        if (A.grp && A.grp.key === key && silent) return;
        if (!silent) { view.replaceChildren(el('div', { class: 'ct-loading' }, 'Đang tải dữ liệu…')); setTitle('Chia nhóm · ' + r.cls, r.term); }
        call('adminLoadClass', [r.cls, r.term]).then(function (d) {
            if (A.cur !== r) return;
            stamp();
            var keep = A.grp && A.grp.key === key ? A.grp : null; // an unsaved plan survives a visit elsewhere
            var byKey = {};
            d.people.forEach(function (p, i) { byKey[p.key] = Object.assign({}, p, { label: personLabel(p, i) }); });
            A.grp = {
                key: key, cls: r.cls, term: r.term, byKey: byKey, constraints: d.constraints || [], newcomers: (d.newcomers || []).length, newKeys: d.newcomers || [],
                active: d.people.filter(function (p) { return !p.stale; }).length,
                saved: d.saved, preset: keep ? keep.preset : 'diverse', mode: keep ? keep.mode : 'size', value: keep ? keep.value : 5,
                plan: keep && keep.plan && keep.plan.dirty ? keep.plan : (d.saved ? { kind: 'saved', label: d.saved.label, groups: d.saved.groups.map(cloneGroup), dirty: false } : null)
            };
            renderGroups();
        }, showError);
    }
    function cloneGroup(g) { return { name: g.name, keys: g.keys.slice() }; }
    function renderGroups() {
        var G = A.grp, view = $('#ct-view');
        setTitle('Chia nhóm · ' + G.cls, [G.term, G.active + ' hồ sơ hợp lệ'].filter(Boolean).join(' · '));
        view.textContent = '';
        var back = el('div', { class: 'ct-toolbar ct-hide-present' });
        back.appendChild(btn('Về lớp ' + G.cls, '', 'fa-arrow-left', function () { go(classHash(G)); }));
        view.appendChild(back);

        // Settings
        var p1 = panel('Cách chia');
        if (G.active < 2) {
            p1.appendChild(el('div', { class: 'ct-note' }, 'Lớp cần ít nhất 2 hồ sơ hợp lệ để chia nhóm. Mở form hồ sơ và cho học viên quét mã QR trước.'));
            view.appendChild(p1);
        } else {
            p1.classList.add('ct-hide-present');
            var grid = el('div', { class: 'ct-grid2' });
            var preset = selectOf(PRESETS.map(function (x) { return [x.id, x.name]; }), G.preset);
            var desc = el('span', { class: 'ct-hint' });
            var fPreset = field('Kiểu chia', preset); fPreset.appendChild(desc);
            var modeWrap = el('div', { class: 'ct-field' });
            modeWrap.appendChild(el('span', { class: 'ct-label' }, 'Chia theo'));
            var radios = el('div', { class: 'ct-radios' });
            var rSize = el('input', { type: 'radio', name: 'ct-gmode', value: 'size' }), rCount = el('input', { type: 'radio', name: 'ct-gmode', value: 'count' });
            rSize.checked = G.mode !== 'count'; rCount.checked = G.mode === 'count';
            var l1 = el('label', { class: 'ct-check' }); l1.appendChild(rSize); l1.appendChild(document.createTextNode(' Số người mỗi nhóm'));
            var l2 = el('label', { class: 'ct-check' }); l2.appendChild(rCount); l2.appendChild(document.createTextNode(' Số nhóm'));
            var num = input({ type: 'number', min: '1', max: String(G.active), 'aria-label': 'Số người mỗi nhóm hoặc số nhóm', style: 'width:90px' }, G.value);
            radios.appendChild(l1); radios.appendChild(l2); radios.appendChild(num);
            modeWrap.appendChild(radios);
            var prev = el('span', { class: 'ct-hint' });
            modeWrap.appendChild(prev);
            grid.appendChild(fPreset); grid.appendChild(modeWrap);
            p1.appendChild(grid);
            var sync = function () {
                G.preset = preset.value; G.mode = rCount.checked ? 'count' : 'size'; G.value = num.value;
                desc.textContent = PRESETS.filter(function (x) { return x.id === G.preset; })[0].desc;
                var sizes = computeSizes(G.active, G.mode, G.value);
                if (!sizes) { prev.textContent = 'Số chưa hợp lệ.'; return; }
                var cnt = {};
                sizes.forEach(function (s) { cnt[s] = (cnt[s] || 0) + 1; });
                prev.textContent = sizes.length + ' nhóm: ' + Object.keys(cnt).sort(function (a, b) { return b - a; }).map(function (s) { return cnt[s] + ' nhóm ' + s + ' người'; }).join(', ');
            };
            [preset, rSize, rCount].forEach(function (x) { x.addEventListener('change', sync); });
            num.addEventListener('input', sync);
            sync();
            var notes = [];
            if (G.constraints.length) notes.push('Có ' + G.constraints.length + ' ràng buộc đã khai trong bảng tính; khi chia sẽ tôn trọng.');
            notes.forEach(function (t) { p1.appendChild(el('div', { class: 'ct-small' }, t)); });
            var placing = G.saved && G.newcomers > 0;
            var go1 = btn(G.saved ? 'Chia lại cả lớp' : (G.plan && G.plan.kind === 'new' ? 'Chia lại' : 'Chia nhóm'), placing ? '' : 'primary', 'fa-shuffle');
            var row = el('div', { class: 'ct-toolbar', style: 'margin:14px 0 0' });
            if (placing) {
                // Late joiners: put them into the saved groups instead of reshuffling everyone.
                var who = G.newKeys.map(function (k) { return G.byKey[k] ? G.byKey[k].label : ''; }).filter(Boolean);
                var call1 = el('div', { class: 'ct-callout' });
                call1.appendChild(el('b', null, G.newcomers + ' người điền form sau lần lưu nhóm gần nhất chưa có nhóm'));
                call1.appendChild(el('div', null, who.slice(0, 12).join(', ') + (who.length > 12 ? ' và ' + (who.length - 12) + ' người khác' : '') + '.'));
                call1.appendChild(el('div', { class: 'ct-hint' }, 'Xếp người mới giữ nguyên các nhóm cũ, chỉ thêm từng người vào nhóm hợp nhất theo kiểu chia đang chọn. Chia lại cả lớp sẽ xáo trộn mọi nhóm.'));
                p1.appendChild(call1);
                var place = btn('Xếp ' + G.newcomers + ' người mới vào nhóm đã lưu', 'primary', 'fa-user-plus');
                place.addEventListener('click', function () {
                    var ps = PRESETS.filter(function (x) { return x.id === G.preset; })[0];
                    busy(place, true, 'Đang xếp…');
                    call('adminPlaceNewcomers', [G.cls, G.term, { weights: ps.w }]).then(function (res) {
                        G.plan = { kind: 'newcomers', label: res.label, groups: res.groups.map(cloneGroup), dirty: true, added: res.added || G.newKeys };
                        renderGroups();
                    }).catch(function (e) { busy(place, false); fail(e); });
                });
                row.appendChild(place);
            }
            row.appendChild(go1); p1.appendChild(row);
            go1.addEventListener('click', function () {
                if (!computeSizes(G.active, G.mode, G.value)) { toast('Hãy kiểm tra số người mỗi nhóm hoặc số nhóm.', 'err'); num.focus(); return; }
                var ps = PRESETS.filter(function (x) { return x.id === G.preset; })[0];
                busy(go1, true, 'Đang chia…');
                call('adminFormGroups', [G.cls, G.term, { mode: G.mode, value: Number(G.value), weights: ps.w, presetName: ps.name }]).then(function (res) {
                    G.plan = { kind: 'new', label: res.label, groups: res.groups.map(cloneGroup), dirty: true };
                    renderGroups();
                }).catch(function (e) { busy(go1, false); fail(e); });
            });
            view.appendChild(p1);
        }

        // Result
        if (!G.plan) {
            if (G.active >= 2) view.appendChild(el('div', { class: 'ct-note' }, 'Lớp chưa có nhóm đã lưu. Chọn cách chia rồi bấm Chia nhóm.'));
            return;
        }
        var plan = G.plan;
        var title = plan.kind === 'new' ? 'Phương án mới, chưa lưu' : plan.kind === 'newcomers' ? 'Nhóm cũ có thêm người mới, chưa lưu' : (plan.dirty ? 'Nhóm đã lưu, có thay đổi chưa lưu' : 'Nhóm đã lưu');
        var save = btn(plan.kind === 'saved' ? 'Lưu thay đổi' : 'Lưu nhóm', 'primary', 'fa-floppy-disk');
        save.hidden = !plan.dirty;
        var undo = btn('Bỏ thay đổi', '', 'fa-rotate-left', function () {
            G.plan = G.saved ? { kind: 'saved', label: G.saved.label, groups: G.saved.groups.map(cloneGroup), dirty: false } : null;
            renderGroups();
        });
        undo.hidden = !plan.dirty;
        var p2 = panel(title, [undo, save]);
        var st = groupStatsLocal(G.byKey, plan.groups, G.constraints);
        var total = plan.groups.reduce(function (s, g) { return s + g.keys.length; }, 0);
        var bf = st.groups.map(function (g) { return g.blau.func; }).filter(function (v) { return v !== null; });
        var bi = st.groups.map(function (g) { return g.blau.ind; }).filter(function (v) { return v !== null; });
        var means = st.groups.map(function (g) { return g.exp ? g.exp.mean : null; }).filter(function (v) { return v !== null; });
        var avg = function (xs) { return xs.reduce(function (s, v) { return s + v; }, 0) / xs.length; };
        var parts = [total + ' người', plan.groups.length + ' nhóm'];
        if (bf.length) parts.push('độ đa dạng chức năng (Blau) trung bình ' + fmt(avg(bf), 2));
        if (bi.length) parts.push('ngành ' + fmt(avg(bi), 2));
        if (means.length) parts.push('kinh nghiệm trung bình mỗi nhóm từ ' + fmt(Math.min.apply(null, means)) + ' đến ' + fmt(Math.max.apply(null, means)) + ' năm');
        p2.appendChild(el('div', { class: 'ct-muted', style: 'margin:-6px 0 12px' }, plan.label + ' · ' + parts.join(' · ')));
        if (st.violations.length) {
            var w = el('div', { class: 'ct-warnbox ct-hide-present', style: 'margin-bottom:12px' });
            w.textContent = 'Chưa thỏa ' + st.violations.length + ' ràng buộc: ' + st.violations.join('; ') + '.';
            p2.appendChild(w);
        }
        var names = plan.groups.map(function (g) { return g.name; });
        var gridG = el('div', { class: 'ct-groups' });
        plan.groups.forEach(function (g, gi) {
            var s = st.groups[gi];
            var box = el('div', { class: 'ct-group' + (s.flagged ? ' flag' : '') });
            var h = el('h3'); h.appendChild(document.createTextNode(g.name)); h.appendChild(el('span', null, g.keys.length + ' người'));
            box.appendChild(h);
            var facts = el('div', { class: 'ct-facts' });
            if (s.distinct.func) facts.appendChild(el('span', { class: 'ct-chip' }, s.distinct.func + ' chức năng'));
            if (s.distinct.ind) facts.appendChild(el('span', { class: 'ct-chip' }, s.distinct.ind + ' ngành'));
            if (s.exp) facts.appendChild(el('span', { class: 'ct-chip' }, 'KN TB ' + fmt(s.exp.mean) + ' năm'));
            if (s.sameOrg.length) facts.appendChild(el('span', { class: 'ct-chip warn', title: s.sameOrg.join(', ') }, 'Cùng công ty'));
            if (facts.children.length) box.appendChild(facts);
            var ul = el('ul');
            g.keys.forEach(function (k) {
                var x = G.byKey[k];
                if (!x) return;
                var li = el('li', { class: 'ct-member' + (x.stale ? ' stale' : '') });
                var nm = el('span', { class: 'nm', title: x.stale ? 'Hồ sơ không còn hiệu lực' : '' }, x.label);
                if (plan.added && plan.added.indexOf(k) >= 0) nm.appendChild(el('span', { class: 'ct-new' }, 'Mới'));
                li.appendChild(nm);
                var sel = selectOf(names.map(function (n) { return [n, n]; }), g.name, { class: 'ct-move ct-hide-present', 'aria-label': 'Chuyển ' + x.label + ' sang nhóm' });
                sel.addEventListener('change', function () {
                    var to = plan.groups.filter(function (t) { return t.name === sel.value; })[0];
                    if (!to || to === g) return;
                    g.keys.splice(g.keys.indexOf(k), 1);
                    to.keys.push(k);
                    plan.dirty = true;
                    keepScroll(renderGroups);
                    toast('Đã chuyển ' + x.label + ' sang ' + to.name + '. Nhớ bấm Lưu.', 'ok');
                });
                li.appendChild(sel);
                ul.appendChild(li);
            });
            if (!g.keys.length) ul.appendChild(el('li', { class: 'ct-muted' }, 'Nhóm trống'));
            box.appendChild(ul);
            gridG.appendChild(box);
        });
        p2.appendChild(gridG);
        p2.appendChild(el('div', { class: 'ct-small ct-hide-present' }, 'Đổi nhóm của một người bằng ô chọn cạnh tên; số liệu của các nhóm tính lại ngay. Chỉ lưu vào bảng tính khi bấm Lưu.'));
        view.appendChild(p2);

        save.addEventListener('click', function () {
            var empty = plan.groups.filter(function (g) { return !g.keys.length; });
            var doSave = function () {
                busy(save, true, 'Đang lưu…');
                var groups = plan.groups.filter(function (g) { return g.keys.length; }).map(cloneGroup);
                var label = plan.kind === 'saved' ? stampLabel(plan.label) : plan.label;
                call('adminSaveGroups', [G.cls, G.term, groups, label]).then(function (r) {
                    G.plan = null; A.grp = null;
                    return afterChange('Đã lưu ' + r.groups + ' nhóm, ' + r.people + ' người cho lớp ' + G.cls + '.');
                }).then(function () { if (A.cur && A.cur.name === 'groups') loadGroups(A.cur, false); }).catch(function (e) { busy(save, false); fail(e); });
            };
            if (G.saved && plan.kind === 'new') {
                var ok = btn('Lưu và thay nhóm cũ', 'primary', 'fa-floppy-disk');
                var m = modal('Thay nhóm đã lưu?', [el('p', { class: 'ct-modal-text' }, 'Lớp ' + G.cls + ' đang có ' + G.saved.groups.length + ' nhóm lưu lúc ' + G.saved.label + '. Lưu phương án mới sẽ thay toàn bộ nhóm cũ.' +
                    (empty.length ? ' Các nhóm trống (' + empty.map(function (g) { return g.name; }).join(', ') + ') sẽ bị bỏ.' : ''))],
                    [btn('Hủy', '', null, function () { m.close(); }), ok]);
                ok.addEventListener('click', function () { m.close(); doSave(); });
            } else doSave();
        });
    }
    /** "07/12/2026 10:00 · Đa dạng tối đa" keeps its preset name, with the time of the hand edit. */
    function stampLabel(label) {
        var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
        var rest = String(label || '').split(' · ').slice(1).join(' · ');
        return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ' · ' + (rest ? rest + ', chỉnh tay' : 'Chỉnh tay');
    }

    function classMeta(cls, term) { return ((A.ov && A.ov.classes) || []).filter(function (c) { return c.cls === cls && c.term === term; })[0] || null; }
    function classActions(d) {
        var bar = el('div', { class: 'ct-toolbar ct-hide-present' });
        bar.appendChild(btn('Chia nhóm', 'primary', 'fa-people-group', function () { go(groupHash(d)); }));
        var open = d.status === 'Mở';
        var tog = btn(open ? 'Đóng form hồ sơ' : 'Mở form hồ sơ', '', open ? 'fa-lock' : 'fa-lock-open');
        tog.addEventListener('click', function () {
            busy(tog, true, 'Đang lưu…');
            call('adminSaveClass', [{ cls: d.cls, term: d.term, status: open ? 'Đóng' : 'Mở' }]).then(function () {
                return afterChange(open ? 'Đã đóng form hồ sơ của lớp ' + d.cls + '.' : 'Đã mở form hồ sơ cho lớp ' + d.cls + '.');
            }).then(function () { load(true); }).catch(function (e) { busy(tog, false); fail(e); });
        });
        bar.appendChild(tog);
        bar.appendChild(btn('Mã QR form hồ sơ', '', 'fa-qrcode', function () { qrFull('Hồ sơ chia nhóm · ' + d.cls, formBase(A.ov && A.ov.baseUrl), null); }));
        bar.appendChild(btn('Sửa lớp', '', 'fa-pen', function () { classModal(classMeta(d.cls, d.term) || { cls: d.cls, term: d.term, status: d.status }); }));
        bar.appendChild(btn('Xóa dữ liệu, giữ lớp', 'danger', 'fa-eraser', function () {
            confirmTyped('Xóa dữ liệu lớp ' + d.cls + (d.term ? ' · ' + d.term : '') + '?',
                'Sẽ xóa ' + d.people.length + ' hồ sơ học viên, ' + d.constraints + ' ràng buộc' + (d.saved ? ' và ' + d.saved.groups.length + ' nhóm đã lưu' : '') +
                ' của lớp này. Lớp vẫn còn trong danh sách nên link form vẫn dùng được để thu lại từ đầu. Lớp khác không bị ảnh hưởng.',
                d.cls, 'Gõ tên lớp ' + d.cls + ' để xác nhận', function (typed) {
                    call('adminDeleteClassData', [d.cls, d.term, typed]).then(function (r) {
                        return afterChange('Đã xóa ' + r.profiles + ' hồ sơ, ' + r.constraints + ' ràng buộc và ' + r.groups + ' dòng nhóm của lớp ' + d.cls + '.');
                    }).then(function () { load(true); }).catch(fail);
                });
        }));
        bar.appendChild(btn('Xóa lớp', 'danger', 'fa-trash', function () {
            confirmTyped('Xóa hẳn lớp ' + d.cls + (d.term ? ' · ' + d.term : '') + '?',
                'Lớp sẽ biến khỏi danh sách và khỏi form hồ sơ của học viên, cùng ' + d.people.length + ' hồ sơ, ' + d.constraints + ' ràng buộc' +
                (d.saved ? ' và ' + d.saved.groups.length + ' nhóm đã lưu' : '') + '.' +
                (d.surveys.length ? ' ' + d.surveys.length + ' khảo sát của lớp vẫn giữ nguyên kèm phản hồi.' : '') +
                ' Bản sao được giữ 30 ngày: bấm Hoàn tác ngay sau khi xóa, hoặc khôi phục ở Cài đặt và kết nối.',
                d.cls, 'Gõ tên lớp ' + d.cls + ' để xác nhận', function (typed) {
                    call('adminDeleteClass', [d.cls, d.term, typed]).then(function (r) {
                        A.grp = null;
                        return loadOverview(true).catch(function () { return null; }).then(function () {
                            go('#/');
                            toastAction('Đã xóa lớp ' + d.cls + ' cùng ' + r.profiles + ' hồ sơ.', 'Hoàn tác', function () { restoreClass(r.batch, d.cls); });
                        });
                    }).catch(fail);
                }, 'Xóa lớp');
        }));
        return bar;
    }
    function restoreClass(batch, name) {
        return call('adminRestoreClass', [batch]).then(function (r) {
            return afterChange('Đã khôi phục lớp ' + r.cls + ' với ' + r.profiles + ' hồ sơ' + (r.groups ? ' và nhóm đã lưu' : '') + '.').then(function () { go(classHash(r)); });
        }).catch(fail);
    }
    function deletedPanel() {
        var p = panel('Lớp đã xóa');
        var box = el('div'); box.appendChild(el('div', { class: 'ct-muted' }, 'Đang tải…'));
        p.appendChild(box);
        call('adminListDeleted').then(function (res) {
            box.textContent = '';
            if (!res.items.length) { box.appendChild(el('div', { class: 'ct-muted' }, 'Không có lớp nào đang chờ khôi phục.')); return; }
            var t = el('table'), th = el('thead'), hr = el('tr');
            ['Lớp', 'Xóa lúc', 'Hồ sơ', 'Tự xóa hẳn ngày', ''].forEach(function (h, i) { hr.appendChild(el('th', { class: i === 2 ? 'n' : '' }, h)); });
            th.appendChild(hr); t.appendChild(th);
            var tb = el('tbody');
            res.items.forEach(function (it) {
                var tr = el('tr');
                tr.appendChild(el('td', null, it.cls + (it.term ? ' · ' + it.term : '')));
                tr.appendChild(el('td', { class: 'ct-nowrap' }, it.deleted));
                tr.appendChild(el('td', { class: 'n' }, String(it.profiles)));
                tr.appendChild(el('td', { class: 'ct-nowrap' }, it.expires));
                var act = el('td', { class: 'ct-nowrap', style: 'text-align:right' });
                var back = btn('Khôi phục', 'sm', 'fa-rotate-left');
                back.addEventListener('click', function () { busy(back, true, 'Đang khôi phục…'); restoreClass(it.batch, it.cls).then(function () { busy(back, false); }); });
                act.appendChild(back);
                act.appendChild(btn('Xóa vĩnh viễn', 'sm danger', null, function () {
                    confirmPlain('Xóa vĩnh viễn lớp ' + it.cls + '?', 'Bản sao ' + it.profiles + ' hồ sơ của lớp sẽ mất hẳn, không khôi phục được nữa.', 'Xóa vĩnh viễn', function () {
                        call('adminPurgeDeleted', [it.batch]).then(function () { toast('Đã xóa vĩnh viễn lớp ' + it.cls + '.', 'ok'); renderSettings(); }, fail);
                    });
                }));
                tr.appendChild(act);
                tb.appendChild(tr);
            });
            t.appendChild(tb); box.appendChild(t);
        }, function (e) { box.textContent = ''; box.appendChild(el('div', { class: 'ct-muted' }, (e && e.message) || 'Không tải được danh sách.')); });
        p.appendChild(el('div', { class: 'ct-small' }, 'Lớp bị xóa được giữ 30 ngày trong một sheet ẩn của bảng tính để khôi phục, sau đó tự xóa hẳn.'));
        return p;
    }
    function classModal(c) {
        var isNew = !c;
        c = c || { cls: '', term: '', status: 'Mở', req: {} };
        var cls = input({ type: 'text', maxlength: '60', placeholder: 'Ví dụ: MBA-K25' }, c.cls);
        var term = input({ type: 'text', maxlength: '40', placeholder: 'Ví dụ: HK1 2026-2027' }, c.term);
        if (!isNew) { cls.readOnly = true; term.readOnly = true; }
        var status = selectOf([['Mở', 'Mở, học viên điền form hồ sơ được'], ['Đóng', 'Đóng']], c.status || 'Mở');
        var grid = el('div', { class: 'ct-grid2' });
        grid.appendChild(field('Tên lớp', cls, isNew ? '' : 'Muốn đổi tên, hãy tạo lớp mới'));
        grid.appendChild(field('Học kỳ', term));
        grid.appendChild(field('Form hồ sơ', status));
        var fields = (A.ov && A.ov.fields) || [];
        var t = el('table', { class: 'ct-reqtable' }), tb = el('tbody'), sels = {};
        fields.forEach(function (f) {
            var r = el('tr');
            r.appendChild(el('td', null, f.label));
            var s = selectOf([['Bắt buộc', 'Bắt buộc'], ['Không bắt buộc', 'Không bắt buộc'], ['Ẩn', 'Ẩn']], (c.req && c.req[f.key]) || f.def);
            sels[f.key] = s;
            var td = el('td'); td.appendChild(s); r.appendChild(td);
            tb.appendChild(r);
        });
        t.appendChild(tb);
        var ok = btn(isNew ? 'Thêm lớp' : 'Lưu', 'primary', 'fa-floppy-disk');
        var m = modal(isNew ? 'Thêm lớp' : 'Sửa lớp ' + c.cls, [grid, el('h3', { class: 'ct-modal-sub' }, 'Thông tin hỏi trên form hồ sơ'), t,
            el('div', { class: 'ct-small' }, 'Cần ít nhất một trong Họ tên, Mã ID, Email không bị ẩn để nhận ra học viên.')],
            [btn('Hủy', '', null, function () { m.close(); }), ok], true);
        setTimeout(function () { (isNew ? cls : status).focus(); }, 30);
        ok.addEventListener('click', function () {
            var req = {}; Object.keys(sels).forEach(function (k) { req[k] = sels[k].value; });
            if (!cls.value.trim()) { toast('Hãy nhập tên lớp.', 'err'); return; }
            if (req.name === 'Ẩn' && req.id === 'Ẩn' && req.email === 'Ẩn') { toast('Hãy để hiện ít nhất một trong Họ tên, Mã ID, Email.', 'err'); return; }
            busy(ok, true, 'Đang lưu…');
            var def = { cls: cls.value.trim(), term: term.value.trim(), status: status.value, req: req };
            call('adminSaveClass', [def]).then(function () {
                m.close();
                return afterChange(isNew ? 'Đã thêm lớp ' + def.cls + '.' : 'Đã lưu lớp ' + def.cls + '.');
            }).then(function () { go(classHash(def)); if (!isNew) load(true); }).catch(function (e) { busy(ok, false); fail(e); });
        });
    }

    function guideLink() {
        var g = el('a', { class: 'ct-btn', href: GUIDE_URL, target: '_blank', rel: 'noopener' });
        g.appendChild(icon('fa-book')); g.appendChild(document.createTextNode('Hướng dẫn cài đặt'));
        return g;
    }
    function renderSettings() {
        setTitle('Cài đặt và kết nối');
        var view = $('#ct-view'); view.textContent = '';
        var ov = A.ov;
        var p1 = panel('Kết nối');
        var dl = el('dl', { class: 'ct-kv' });
        var row = function (k, v) { dl.appendChild(el('dt', null, k)); var dd = el('dd'); if (typeof v === 'string') dd.textContent = v; else dd.appendChild(v); dl.appendChild(dd); };
        row('Ứng dụng web', EXEC_RE.test(A.exec) ? A.exec.replace(/(\/s\/.{6}).+(.{6}\/exec)$/, '$1…$2') : 'Chưa gắn (config.js)');
        row('Bảng tính', ov ? ov.sheet : 'Chưa đọc được');
        var base = ov ? formBase(ov.baseUrl) : SITE_FORM;
        row('Link form học viên', base);
        p1.appendChild(dl);
        var acts = el('div', { class: 'ct-toolbar', style: 'margin-top:14px' });
        if (ov && /^https:\/\/docs\.google\.com\/spreadsheets\//.test(ov.sheetUrl || '')) {
            var sh = el('a', { class: 'ct-btn', href: ov.sheetUrl, target: '_blank', rel: 'noopener' });
            sh.appendChild(icon('fa-table')); sh.appendChild(document.createTextNode('Mở bảng tính')); acts.appendChild(sh);
        }
        if (ov && ov.baseUrl !== SITE_FORM) {
            var fix = btn('Dùng link form trên website', 'primary', 'fa-link');
            fix.addEventListener('click', function () {
                busy(fix, true, 'Đang lưu…');
                call('ksSetBaseUrl', [SITE_FORM]).then(function () { return afterChange('Mã QR và link khảo sát từ nay dùng ' + SITE_FORM + '.'); })
                    .then(renderSettings).catch(function (e) { busy(fix, false); fail(e); });
            });
            acts.appendChild(fix);
        }
        var cfg = el('a', { class: 'ct-btn', href: 'https://github.com/drnhphu/drnhphu.github.io/edit/main/class-tool/config.js', target: '_blank', rel: 'noopener' });
        cfg.appendChild(el('i', { class: 'fa-brands fa-github', 'aria-hidden': 'true' })); cfg.appendChild(document.createTextNode('Sửa config.js')); acts.appendChild(cfg);
        acts.appendChild(guideLink());
        p1.appendChild(acts);
        if (ov && ov.baseUrl !== SITE_FORM) p1.appendChild(el('div', { class: 'ct-small' }, 'Link form học viên nên là ' + SITE_FORM + ': link này giữ nguyên khi bạn tạo bản triển khai mới, nên mã QR đã in vẫn dùng được.'));
        view.appendChild(p1);

        var p2 = panel('Đổi mật khẩu dashboard');
        var cur = input({ type: 'password', autocomplete: 'current-password' });
        var n1 = input({ type: 'password', autocomplete: 'new-password', minlength: '8' });
        var n2 = input({ type: 'password', autocomplete: 'new-password', minlength: '8' });
        var g = el('div', { class: 'ct-grid3' });
        g.appendChild(field('Mật khẩu hiện tại', cur)); g.appendChild(field('Mật khẩu mới', n1, 'Ít nhất 8 ký tự')); g.appendChild(field('Nhập lại mật khẩu mới', n2));
        p2.appendChild(g);
        var save = btn('Đổi mật khẩu', 'primary', 'fa-key');
        var r2 = el('div', { class: 'ct-toolbar', style: 'margin-top:12px;margin-bottom:0' }); r2.appendChild(save); p2.appendChild(r2);
        save.addEventListener('click', function () {
            if (cur.value !== A.pw) { toast('Mật khẩu hiện tại chưa đúng.', 'err'); cur.select(); return; }
            if (n1.value.length < 8) { toast('Mật khẩu mới cần ít nhất 8 ký tự.', 'err'); n1.focus(); return; }
            if (n1.value !== n2.value) { toast('Hai lần nhập mật khẩu mới chưa khớp.', 'err'); n2.select(); return; }
            busy(save, true, 'Đang lưu…');
            api('setPassword', { newPw: n1.value }).then(function () {
                A.pw = n1.value;
                if (A.onPassword) A.onPassword(n1.value);
                cur.value = n1.value = n2.value = '';
                busy(save, false);
                toast('Đã đổi mật khẩu. Lần sau mở dashboard bằng mật khẩu mới.', 'ok');
            }).catch(function (e) { busy(save, false); fail(e); });
        });
        p2.appendChild(el('div', { class: 'ct-small' }, 'Mật khẩu chỉ lưu dạng băm trong bảng tính. Quên mật khẩu: mở bảng tính, menu Class Tool > Mật khẩu dashboard web để đặt lại.'));
        view.appendChild(p2);

        view.appendChild(deletedPanel());

        var p3 = panel('Phím tắt và mẹo trình chiếu');
        var ul = el('ul', { class: 'ct-steps' });
        ['Bấm Trình chiếu để ẩn thanh bên và các nút; Esc để thoát.',
         'Ở màn lớp, chọn phần nào hiện bằng các nút "Hiện trên màn hình". Lựa chọn được nhớ riêng cho từng lớp trên máy này.',
         'Ở thẻ Thống kê của khảo sát, bấm biểu tượng con mắt trên một câu để ẩn câu đó khi chiếu.',
         'Bật Tự cập nhật để số liệu tự tải lại mỗi 30 giây trong lúc học viên đang trả lời.',
         'Mã QR phóng to hiện số phản hồi, tự cập nhật mỗi 15 giây.'].forEach(function (t) { ul.appendChild(el('li', null, t)); });
        p3.appendChild(ul);
        view.appendChild(p3);
    }

    // ---------------------------------------------------------------- start
    function start(opts) {
        A.pw = opts.pw; A.exec = String(opts.exec || '').trim(); A.onLock = opts.onLock || null; A.onPassword = opts.onPassword || null;
        A.cur = null; A.ks = null; A.draft = null;
        buildShell();
        A.fresh = !!opts.ov;
        if (opts.ov) { A.ov = opts.ov; stamp(); $('#ct-sheet').textContent = opts.ov.sheet || 'Đã kết nối'; renderNav(); }
        route();
        if (A.cur.name !== 'overview') loadOverview(false).catch(function () { /* the screen shows the setup card */ });
    }

    /** Used by the login form: the password is checked by the spreadsheet, not by this page. */
    function check(exec, pw) { return post(String(exec || '').trim(), pw, 'overview'); }

    window.ClassToolApp = { start: start, check: check, _test: { describe: describe, cronbach: cronbach, chiSquare: chiSquare } };
})();
