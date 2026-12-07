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
        pw: '', exec: '', vault: null, onLock: null, root: null,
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
    function api(action, args) {
        if (!EXEC_RE.test(A.exec)) return Promise.reject(Object.assign(new Error('Chưa gắn link ứng dụng web.'), { code: 'NO_EXEC' }));
        return fetch(A.exec, {
            method: 'POST', redirect: 'follow',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ pw: A.pw, action: action, args: args || {} })
        }).then(function (r) {
            if (!r.ok) throw Object.assign(new Error('Máy chủ trả lỗi ' + r.status + '.'), { code: 'HTTP' });
            return r.json();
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
            '    <div class="ct-sec">Lớp học</div><div id="ct-nav-classes"><div class="ct-empty-nav">Đang tải danh sách lớp…</div></div>' +
            '    <div class="ct-sec">Khảo sát</div><div id="ct-nav-surveys"><div class="ct-empty-nav">Đang tải danh sách khảo sát…</div></div>' +
            '    <div class="ct-sec">Hệ thống</div>' +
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
            var q = A.root && A.root.querySelector('.ct-qrfull');
            if (q) q.remove(); else unpresent();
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
        A.root.remove(); A.root = null; A.pw = ''; A.vault = null; A.ov = null; A.data = null;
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
        if (parts[0] === 's' && parts[1]) return { name: 'survey', code: parts[1] };
        if (parts[0] === 'settings') return { name: 'settings' };
        return { name: 'overview' };
    }
    function classHash(c) { return '#/c/' + encodeURIComponent(c.cls) + '/' + encodeURIComponent(c.term); }
    function surveyHash(code) { return '#/s/' + encodeURIComponent(code); }
    function route() {
        var r = parseHash();
        var same = A.cur && A.cur.name === r.name && A.cur.code === r.code && A.cur.cls === r.cls && A.cur.term === r.term;
        A.cur = r;
        if (!same) { A.flt = { fi: '', fv: '' }; A.xt = { r: '', c: '' }; A.data = null; }
        markNav();
        load(false);
    }
    function refresh(silent) { loadOverview(true).catch(function () { return null; }).then(function () { if (A.root) load(silent); }); }
    function load(silent) {
        var r = A.cur, view = $('#ct-view');
        if (r.name === 'settings') { renderSettings(); return; }
        if (r.name === 'overview') {
            if (!silent || !A.ov) view.replaceChildren(el('div', { class: 'ct-loading' }, 'Đang tải dữ liệu…'));
            loadOverview(silent).then(renderOverview, showError);
            return;
        }
        if (!silent) { view.replaceChildren(el('div', { class: 'ct-loading' }, 'Đang tải dữ liệu…')); setTitle(r.name === 'class' ? r.cls : 'Khảo sát ' + r.code); }
        var call = r.name === 'class' ? api('class', { cls: r.cls, term: r.term }) : api('survey', { code: r.code });
        call.then(function (d) {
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
        var key = r.name === 'class' ? 'c|' + r.cls + '|' + r.term : r.name === 'survey' ? 's|' + r.code : '';
        A.root.querySelectorAll('.ct-item').forEach(function (b) {
            var go2 = b.getAttribute('data-go');
            var on = b.getAttribute('data-key') === key || (go2 === '#/' && r.name === 'overview') || (go2 === '#/settings' && r.name === 'settings');
            b.classList.toggle('on', on);
        });
    }

    // ---------------------------------------------------------------- errors and setup
    function setupCard(err) {
        var p = el('div', { class: 'ct-panel' });
        var hd = el('div', { class: 'ct-hd' }); hd.appendChild(el('h2', null, 'Kết nối dashboard với bảng tính')); p.appendChild(hd);
        var msg = { NO_EXEC: 'Trang chưa biết link ứng dụng web của Class Tool.',
                    NO_PASSWORD: 'Bảng tính chưa bật dashboard web.',
                    BAD_PASSWORD: 'Mật khẩu dashboard trong bảng tính khác mật khẩu vừa nhập ở trang này.',
                    LOCKED: err.message,
                    NET: 'Không gọi được ứng dụng web Class Tool. Thường do một trong ba lý do: link /exec trong config.js không còn hoạt động (bản triển khai bị lưu trữ, hoặc đã tạo bản triển khai mới); bản triển khai chưa có tệp Api.gs; quyền truy cập chưa là Bất kỳ ai.' }[err.code] || err.message;
        p.appendChild(el('div', { class: err.code === 'LOCKED' ? 'ct-warnbox' : 'ct-errbox' }, msg));
        var ol = el('ol', { class: 'ct-steps' });
        ol.appendChild(el('li', { html: 'Tạo Google Sheet và triển khai ứng dụng web theo hướng dẫn cài đặt (Bước 1 đến 4). Lần triển khai mới nhất phải có tệp <code>Api.gs</code>.' }));
        ol.appendChild(el('li', { html: 'Dán link kết thúc bằng <code>/exec</code> vào tệp <code>class-tool/config.js</code> trên GitHub rồi bấm Commit changes.' }));
        ol.appendChild(el('li', { html: 'Trong bảng tính, mở menu <b>Class Tool &gt; Mật khẩu dashboard web</b> và đặt mật khẩu trùng mật khẩu trang này.' }));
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
        if (A.vault && A.vault.guideUrl) {
            var g = el('a', { class: 'ct-btn', href: A.vault.guideUrl, target: '_blank', rel: 'noopener' });
            g.appendChild(icon('fa-book')); g.appendChild(document.createTextNode('Hướng dẫn cài đặt')); row.appendChild(g);
        }
        row.appendChild(btn('Tải lại', 'primary', 'fa-arrows-rotate', function () { refresh(false); }));
        p.appendChild(row);
        return p;
    }
    function showError(err) {
        var view = $('#ct-view');
        if (['NO_EXEC', 'NO_PASSWORD', 'BAD_PASSWORD', 'LOCKED', 'NET'].indexOf(err.code) >= 0) {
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
        if (!ov.surveys.length) ps.appendChild(el('div', { class: 'ct-note' }, 'Chưa có đợt khảo sát. Tạo trong bảng tính: Class Tool > Khảo sát và thống kê.'));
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
        tiles.appendChild(tile('Người mới chưa vào nhóm', fmt(d.newcomers, 0), d.newcomers ? 'xếp trong bảng tính' : ''));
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
            var list = cats.map(function (k) { return { label: k, n: counts[k] || 0 }; });
            if (A.opts.order === 'count') list.sort(function (a, b) { return b.n - a.n; });
            if (list.length > 8) list = list.filter(function (x) { return x.n > 0; });
            var c = card(f.vi, answered + '/' + people.length + ' đã điền');
            bars(c, list, answered, 'trong ' + answered + ' người đã điền');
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
            p.appendChild(el('div', { class: 'ct-note' }, 'Lớp này chưa lưu nhóm. Chia nhóm trong bảng tính: Class Tool > Mở bảng chia nhóm, rồi bấm Lưu.'));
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
            p.appendChild(el('div', { class: 'ct-note' }, 'Chưa có đợt khảo sát nào ghi lớp ' + d.cls + '. Tạo trong bảng tính: Class Tool > Khảo sát và thống kê.'));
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
            }).then(after, function (e) { b.disabled = false; alert(e.message); });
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
        var list = cats.map(function (k) { return { label: k, n: counts[k] || 0, legacy: !!legacy[k] }; });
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
            if (f.type === TY.CHOICE) renderChoice(c, f, values);
            else if (f.type === TY.MULTI) renderMulti(c, f, values);
            else if (f.type === TY.SCALE) renderScale(c, f, values);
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
    function renderChoice(c, f, values) {
        var r = choiceCats(f, values), base = r.answered;
        if (!base) return empty(c);
        if (A.opts.view === 'table') {
            c.appendChild(table(['Lựa chọn', 'Số lượng', 'Phần trăm'],
                r.list.map(function (x) { return [x.label + (x.legacy ? ' (không còn trong danh sách)' : ''), fmt(x.n, 0), fmt(pct(x.n, base)) + '%']; })
                    .concat([['Tổng số người trả lời', fmt(base, 0), '100%']]), 1));
        } else {
            var shown = r.list.length > 8 ? r.list.filter(function (x) { return x.n > 0; }) : r.list;
            bars(c, shown, base, 'trong ' + base + ' người trả lời');
            var hid = r.list.length - shown.length;
            note(c, 'Phần trăm tính trên ' + base + ' người trả lời câu này.' + (hid ? ' Ẩn ' + hid + ' lựa chọn không ai chọn.' : ''));
        }
        otherList(c, r.texts);
    }
    function renderMulti(c, f, values) {
        var r = choiceCats(f, values), base = r.answered;
        if (!base) return empty(c);
        if (A.opts.view === 'table') {
            c.appendChild(table(['Lựa chọn', 'Số người chọn', '% người trả lời'],
                r.list.map(function (x) { return [x.label + (x.legacy ? ' (không còn trong danh sách)' : ''), fmt(x.n, 0), fmt(pct(x.n, base)) + '%']; }), 1));
        } else {
            bars(c, r.list.length > 8 ? r.list.filter(function (x) { return x.n > 0; }) : r.list, base, 'trong ' + base + ' người trả lời');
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
    function renderScale(c, f, values) {
        var xs = values.filter(function (v) { return typeof v === 'number'; });
        var s = describe(xs);
        if (!s) return empty(c);
        var list = scalePoints(f).map(function (v) { return { label: pointLabel(f, v), short: pointLabel(f, v), n: xs.filter(function (x) { return x === v; }).length }; });
        if (A.opts.view === 'table') c.appendChild(table(['Mức', 'Số lượng', 'Phần trăm'], list.map(function (x) { return [x.label, fmt(x.n, 0), fmt(pct(x.n, s.n)) + '%']; }), 1));
        else bars(c, list, s.n, 'trong ' + s.n + ' người trả lời');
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
        t.appendChild(tb); c.appendChild(t);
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
    function renderSettings() {
        setTitle('Cài đặt và kết nối');
        var view = $('#ct-view'); view.textContent = '';
        var p1 = panel('Kết nối');
        var dl = el('dl', { class: 'ct-kv' });
        var row = function (k, v) { dl.appendChild(el('dt', null, k)); var dd = el('dd'); if (typeof v === 'string') dd.textContent = v; else dd.appendChild(v); dl.appendChild(dd); };
        row('Ứng dụng web', EXEC_RE.test(A.exec) ? A.exec.replace(/(\/s\/.{6}).+(.{6}\/exec)$/, '$1…$2') : 'Chưa gắn (config.js)');
        row('Bảng tính', A.ov ? A.ov.sheet : 'Chưa đọc được');
        row('Link form học viên', A.ov ? formBase(A.ov.baseUrl) : SITE_FORM);
        p1.appendChild(dl);
        var acts = el('div', { class: 'ct-toolbar', style: 'margin-top:14px' });
        if (A.vault && /^https:\/\/docs\.google\.com\/spreadsheets\//.test(A.vault.sheetUrl || '')) {
            var sh = el('a', { class: 'ct-btn primary', href: A.vault.sheetUrl, target: '_blank', rel: 'noopener' });
            sh.appendChild(icon('fa-table')); sh.appendChild(document.createTextNode('Mở bảng tính')); acts.appendChild(sh);
        }
        var cfg = el('a', { class: 'ct-btn', href: 'https://github.com/drnhphu/drnhphu.github.io/edit/main/class-tool/config.js', target: '_blank', rel: 'noopener' });
        cfg.appendChild(el('i', { class: 'fa-brands fa-github', 'aria-hidden': 'true' })); cfg.appendChild(document.createTextNode('Sửa config.js')); acts.appendChild(cfg);
        p1.appendChild(acts);
        p1.appendChild(el('div', { class: 'ct-small' }, 'Đổi mật khẩu: đặt lại cùng lúc ở hai nơi, trong bảng tính (Class Tool > Mật khẩu dashboard web) và ở trang này (nhờ mã hóa lại trang). Nếu hai nơi khác nhau, dashboard báo không đọc được dữ liệu.'));
        view.appendChild(p1);

        var p2 = panel('Cài đặt và cập nhật mã');
        p2.appendChild(el('p', { class: 'ct-muted', style: 'margin-bottom:12px' }, 'Gói mã gồm 7 tệp cho Apps Script' + (A.vault && A.vault.built ? ', bản ngày ' + A.vault.built.split('-').reverse().join('/') : '') + '. Sau khi thay mã, cập nhật Phiên bản mới cho bản triển khai.'));
        var a2 = el('div', { class: 'ct-toolbar' });
        if (A.vault && A.vault.zip) a2.appendChild(btn('Tải mã nguồn (.zip)', 'primary', 'fa-download', function () {
            var bin = atob(A.vault.zip), arr = new Uint8Array(bin.length);
            for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
            var a = el('a', { href: URL.createObjectURL(new Blob([arr], { type: 'application/zip' })), download: A.vault.zipName || 'class-tool-code.zip' });
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
        }));
        if (A.vault && A.vault.guideUrl) {
            var g = el('a', { class: 'ct-btn', href: A.vault.guideUrl, target: '_blank', rel: 'noopener' });
            g.appendChild(icon('fa-book')); g.appendChild(document.createTextNode('Hướng dẫn cài đặt')); a2.appendChild(g);
        }
        p2.appendChild(a2);
        p2.appendChild(el('div', { class: 'ct-small' }, 'Hướng dẫn mở trên Claude, cần đăng nhập tài khoản Claude của tôi.'));
        view.appendChild(p2);

        var p3 = panel('Phím tắt và mẹo trình chiếu');
        var ul = el('ul', { class: 'ct-steps' });
        ['Bấm Trình chiếu để ẩn thanh bên và các nút; Esc để thoát.',
         'Ở màn lớp, chọn phần nào hiện bằng các nút "Hiện trên màn hình". Lựa chọn được nhớ riêng cho từng lớp trên máy này.',
         'Ở màn khảo sát, bấm biểu tượng con mắt trên một câu để ẩn câu đó khi chiếu.',
         'Bật Tự cập nhật để số liệu tự tải lại mỗi 30 giây trong lúc học viên đang trả lời.',
         'Mã QR phóng to hiện số phản hồi, tự cập nhật mỗi 15 giây.'].forEach(function (t) { ul.appendChild(el('li', null, t)); });
        p3.appendChild(ul);
        view.appendChild(p3);
    }

    // ---------------------------------------------------------------- start
    function start(opts) {
        A.pw = opts.pw; A.exec = String(opts.exec || '').trim(); A.vault = opts.vault || null; A.onLock = opts.onLock || null;
        A.cur = null;
        buildShell();
        route();
        if (A.cur.name !== 'overview') loadOverview(false).catch(function () { /* the screen shows the setup card */ });
    }

    window.ClassToolApp = { start: start, _test: { describe: describe, cronbach: cronbach, chiSquare: chiSquare } };
})();
