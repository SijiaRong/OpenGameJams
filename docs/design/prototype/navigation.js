(() => {
  const root = document.getElementById('ogj-prototype');
  const home = root.querySelector('#ogj-roles');
  const viewport = root.querySelector('.p-viewport');
  const backButton = root.querySelector('.p-back');
  const mainTabBar = root.querySelector('.p-main-tabs');
  const mainTabs = new Map([...mainTabBar.querySelectorAll('[data-main-tab]')].map((button) => [button.dataset.mainTab, button]));
  const screenTitle = root.querySelector('.p-navigation h1');
  const screenBody = root.querySelector('.p-screen-body');
  const proofControl = root.querySelector('#ogj-proof-control');
  const screens = new Map([...root.querySelectorAll('template[data-screen]')]
    .map((template) => [template.dataset.screen, template]));
  const entries = [...home.querySelectorAll('.event-entry')];
  const cityFilter = home.querySelector('[data-city-filter]');
  const eventCount = home.querySelector('[data-city-count]');
  const logos = new Map([...home.querySelectorAll('.logo[data-go="partner"]')].map((button) => [
    new URLSearchParams(button.dataset.params).get('partner'), button.querySelector('img').getAttribute('src')
  ]));

  const events = {
    shanghai: {
      name: '周末 Game Jam', intro: '用 48 小时组队做一款小游戏，周日现场试玩。', city: '上海',
      date: '12 月 19 日–20 日', host: '上海独立游戏社', score: '4',
      assignments: { cohost: ['campus', 'meetup'], sponsor: ['actionlink'], media: ['founderpark'], venue: ['caohejing'] },
      sponsorTypes: { actionlink: ['产品赞助'] },
      schedule: '12 月 19 日 09:30 签到与揭题\n12 月 19 日 11:00 组队创作\n12 月 20 日 15:00 作品展示与试玩'
    },
    shenzhen: {
      name: '深圳独立游戏 Jam', intro: '围绕同一个主题做可试玩的原型，新手也可以组队。', city: '深圳',
      date: '12 月 20 日', host: '深圳开发者社区', score: '0',
      schedule: '09:30 签到与揭题\n10:30 自由组队\n16:00 原型试玩'
    },
    beijing: {
      name: '冬日创作 Jam', intro: '用一个周末做出有冬日主题的游戏，最后一起试玩。', city: '北京',
      date: '12 月 26 日–27 日', host: '北京高校游戏社', score: '5',
      schedule: '12 月 26 日 10:00 开场与组队\n12 月 26 日 12:00 开发\n12 月 27 日 15:00 作品演示'
    }
  };
  const categories = { sponsor: '赞助方', media: '媒体合作方', venue: '场地合作方' };
  const roleSummaries = {
    organizer: '发起活动或受邀协办',
    sponsor: '提供资金、虚拟产品或实物支持',
    media: '提供活动报道、拍摄或传播',
    venue: '提供空间、设备和可用档期'
  };
  const roleIcons = {
    organizer: ['flag', 'p-icon-tile--amber'],
    sponsor: ['handshake'],
    media: ['megaphone', 'p-icon-tile--mint'],
    venue: ['map-pin', 'p-icon-tile--amber']
  };
  const organizerDirectory = { campus: '高校游戏制作社', meetup: '独立开发者沙龙' };
  const roleStatusLabels = { unverified: '申请', pending: '待审核', approved: '已开通' };
  const proofLabels = {
    'id-card': '身份证', 'business-license': '营业执照',
    'representative-id': '经办人身份证', 'company-authorization': '盖章的企业授权委托书'
  };
  const partners = {
    actionlink: ['Action&Link', 'sponsor', 'Action&Link 提供体感游戏工具。'],
    kimi: ['Kimi', 'sponsor', '月之暗面研发的 AI 助手。'],
    hi3d: ['Hi3D', 'sponsor', '面向开发者和创作者的 AI 3D 建模工具。'],
    zhenfund: ['真格基金', 'sponsor', '关注早期创业团队的投资机构。'],
    xiaohongshu: ['小红书', 'media', '以用户分享和兴趣内容为主的社区。'],
    founderpark: ['Founder Park', 'media', '极客公园孵化的科技创业者社区。'],
    caohejing: ['漕河泾高科技园', 'venue', '上海漕河泾开发区的科技创新园区。']
  };
  const values = Object.create(null);
  const records = { creation: new Map(), signup: new Map(), provider: new Map() };
  const workingCreations = new Map();
  const organizerNotes = {
    unverified: '提交基本资料与办赛经历，审核通过后可发起活动。',
    pending: '资料待审核。通过后会开放发起活动权限。',
    approved: '发起人资格已通过，可以发起活动。'
  };
  const firstOrganizerContactNote = '工作人员可能会联系你，了解你的办赛计划和需要的支持。请保持电话畅通，并留意邮件、微信消息和好友申请。';
  let signedIn = false;
  let organizerStatus = 'unverified';
  let creationSequence = 0;
  const trail = [];
  const mainTabStates = new Map();
  let current = { name: 'home', params: {} };

  function companyProofSummary(representative) {
    return representative === 'agent'
      ? '营业执照、经办人身份证、企业授权委托书（示例）'
      : '营业执照、经办人身份证（示例）';
  }

  function bindings(params) {
    const event = events[params.event] || events.shanghai;
    const assignments = event.assignments || {};
    const sponsor = assignments.sponsor?.[0];
    const partner = partners[params.partner] || partners.actionlink;
    const category = params.category || partner[1];
    const providerRecord = records.provider.get(category);
    const submitted = params.mode === 'submit';
    const experienced = values.organizerExperience === '有';
    const approved = organizerStatus === 'approved';
    const companyOrganizer = values.organizerSubject === 'company';
    return {
      ...values,
      eventName: event.name, eventIntro: event.intro, eventCity: event.city, eventDate: event.date,
      eventHost: event.host, eventSponsor: partners[sponsor]?.[0], eventSponsorLogo: sponsor, eventAssignments: assignments,
      eventScore: event.score, eventSchedule: event.schedule, eventSponsorTypes: event.sponsorTypes || {},
      partnerName: partner[0], partnerCategory: categories[category], partnerDescription: partner[2],
      categoryLabel: categories[category],
      roleLabel: params.role === 'audience' ? '观众' : '选手',
      accountState: signedIn ? 'signed-in' : 'signed-out',
      organizerStatus,
      accountLabel: signedIn ? '微信演示账号' : '尚未登录 · 演示预览',
      organizerStatusLabel: approved ? '已通过 · 演示' : '待审核 · 演示',
      organizerStatusTitle: approved ? '发起人资格已通过' : '已提交发起人资料',
      organizerSubjectLabel: companyOrganizer ? '企业' : '个人',
      organizerProofLabel: companyOrganizer ? companyProofSummary(values.organizerRepresentative) : '身份证（示例）',
      firstOrganizerContactNote,
      organizerStatusNote: approved ? organizerNotes.approved : experienced
        ? '平台将核实你提供的往届活动资料。'
        : firstOrganizerContactNote,
      organizerReviewMethod: experienced ? '核实往届活动' : '工作人员沟通审核',
      providerRecordName: providerRecord?.name,
      providerProofLabel: providerRecord && companyProofSummary(providerRecord.representative),
      providerSponsorTypes: providerRecord?.sponsorTypes.join('、'),
      providerStatus: providerRecord?.status,
      providerStatusLabel: roleStatusLabels[providerRecord?.status],
      providerStatusTitle: providerRecord?.status === 'approved' ? '合作身份已开通' : '申请已记录',
      createCohostNames: values.createCohosts?.split('、').map((key) => organizerDirectory[key]).filter(Boolean).join('、'),
      createDateLabel: values.createDate?.replace('T', ' '),
      createEndDateLabel: values.createEndDate?.replace('T', ' '),
      createRegistrationEndLabel: values.createRegistrationEnd?.replace('T', ' '),
      createModeLabel: submitted ? '已提交活动审核' : '草稿已保存',
      createModeNote: submitted ? '活动通过发布审核后才会公开。平台会跟进提交的资源需求。' : '演示草稿已暂存在本次预览，可返回继续编辑。',
      createCohostStatus: submitted ? '待接受邀请' : '计划邀请'
    };
  }

  function updateConditionalFields(view, data, form) {
    for (const section of view.querySelectorAll('[data-field]')) {
      const { field, value } = section.dataset;
      const controls = form?.elements.namedItem(field);
      const selected = controls ? new FormData(form).getAll(field) : (data[field] || '').split('、').filter(Boolean);
      section.hidden = value ? !value.split('|').some((option) => selected.includes(option)) : !selected.length;
      for (const input of section.querySelectorAll('input, select, textarea')) {
        input.disabled = Boolean(input.closest('[hidden]'));
      }
    }
    for (const group of form?.querySelectorAll('[data-required-choice]') || []) {
      const choices = [...group.querySelectorAll('input[type="checkbox"]:enabled')];
      choices[0]?.setCustomValidity(choices.some((choice) => choice.checked) ? '' : '请选择至少一种赞助方式。');
    }
  }

  function fillCreditLogo(tile, key) {
    const source = logos.get(key);
    if (source) {
      const image = document.createElement('img');
      image.alt = '';
      image.src = source;
      if (key === 'founderpark') image.classList.add('p-logo-monochrome');
      tile.append(image);
    } else {
      const icon = document.createElement('i');
      icon.className = 'p-icon';
      icon.dataset.lucide = 'users-round';
      tile.classList.add('p-icon-tile', 'p-icon-tile--small');
      tile.append(icon);
    }
    tile.hidden = false;
  }

  function populateCreditLogos(view, data) {
    for (const tile of view.querySelectorAll('[data-credit-logo]')) {
      const label = tile.dataset.creditLogo;
      if (data[label]) fillCreditLogo(tile, data[label + 'Logo']);
    }
  }

  function populateAssignments(view, assignments, sponsorTypes) {
    for (const row of view.querySelectorAll('[data-event-assignment]')) {
      const role = row.dataset.eventAssignment;
      const members = assignments[role] || [];
      if (!members.length && role !== 'sponsor') continue;
      row.hidden = false;
      const cell = row.querySelector('dd');
      if (!members.length) continue;
      cell.textContent = '';
      for (const key of members) {
        const name = organizerDirectory[key] || partners[key][0];
        const credit = document.createElement('span');
        credit.className = 'p-credit';
        const tile = document.createElement('span');
        tile.className = 'p-credit-logo';
        tile.setAttribute('aria-hidden', 'true');
        fillCreditLogo(tile, key);
        const label = document.createElement('span');
        label.className = 'event-assignment-name';
        label.textContent = name;
        if (role === 'sponsor' && sponsorTypes[key]?.length) {
          const types = document.createElement('small');
          types.className = 'p-muted';
          types.textContent = sponsorTypes[key].join('、');
          label.append(types);
        }
        credit.append(tile, label);
        cell.append(credit);
      }
    }
  }

  function populateRoleOptions(view) {
    const template = view.querySelector('template[data-role-options]');
    if (!template) return;
    for (const [role, summary] of Object.entries(roleSummaries)) {
      const row = template.content.cloneNode(true);
      const organizer = role === 'organizer';
      const status = organizer ? organizerStatus : records.provider.get(role)?.status || 'unverified';
      const button = row.querySelector('button');
      button.dataset.go = organizer ? 'organizer-application' : 'provider-form';
      if (!organizer) button.dataset.params = 'category=' + role;
      const [iconName, tileTone] = roleIcons[role];
      const tile = row.querySelector('[data-role-icon]');
      if (tileTone) tile.classList.add(tileTone);
      tile.querySelector('i').dataset.lucide = iconName;
      row.querySelector('[data-role-name]').textContent = organizer ? '活动组织者' : categories[role];
      row.querySelector('[data-role-summary]').textContent = summary;
      row.querySelector('[data-role-status]').textContent = roleStatusLabels[status];
      template.before(row);
    }
  }

  function populateCohostOptions(view) {
    const template = view.querySelector('template[data-cohost-options]');
    if (!template) return;
    for (const [key, name] of Object.entries(organizerDirectory)) {
      const option = template.content.cloneNode(true);
      option.querySelector('input').value = key;
      option.querySelector('span').textContent = name;
      template.before(option);
    }
  }

  function populate(view, params) {
    const data = bindings(params);
    for (const element of view.querySelectorAll('[data-if-category], [data-if-role], [data-if-mode]')) {
      const hide = ['category', 'role', 'mode'].some((key) =>
        element.hasAttribute('data-if-' + key) &&
        !element.getAttribute('data-if-' + key).split('|').includes(params[key])
      );
      element.hidden = hide;
      if (hide) for (const input of element.querySelectorAll('input, select, textarea')) input.disabled = true;
    }
    for (const element of view.querySelectorAll('[data-bind]')) {
      element.textContent = data[element.dataset.bind] || element.dataset.fallback || '—';
    }
    populateCreditLogos(view, data);
    populateAssignments(view, data.eventAssignments, data.eventSponsorTypes);
    populateRoleOptions(view);
    populateCohostOptions(view);
    for (const proof of view.querySelectorAll('[data-proof]')) {
      const name = proofLabels[proof.dataset.proof];
      proof.append(proofControl.content.cloneNode(true));
      proof.querySelector('[data-proof-label]').textContent = '上传' + name + '（必填）';
      proof.querySelector('[data-proof-toggle]').setAttribute('aria-label', '添加' + name + '示例');
    }
    for (const template of view.querySelectorAll('template[data-record-list]')) {
      for (const record of [...records[template.dataset.recordList].values()].reverse()) {
        const row = template.content.cloneNode(true);
        const recordData = { ...record, statusLabel: roleStatusLabels[record.status] };
        for (const label of row.querySelectorAll('[data-record-text]')) label.textContent = recordData[label.dataset.recordText] || '';
        const target = row.querySelector('[data-go]');
        if (target && record.params) target.dataset.params = record.params;
        if (target && record.route) target.dataset.go = record.route;
        template.before(row);
      }
    }
    for (const image of view.querySelectorAll('img[data-image]')) {
      const key = image.dataset.image === 'partner' ? params.partner || 'actionlink' : image.dataset.image;
      if (logos.has(key)) image.src = logos.get(key);
      if (key === 'founderpark') image.classList.add('p-logo-monochrome');
    }
    for (const tab of view.querySelectorAll('[data-category-tab]')) {
      tab.setAttribute('aria-pressed', String(tab.dataset.categoryTab === params.category));
    }
    for (const logo of view.querySelectorAll('[data-partner-logo]')) {
      logo.dataset.look = params.partner || 'actionlink';
    }
    for (const stars of view.querySelectorAll('[data-rating-stars]')) {
      const score = Number(data.eventScore);
      stars.textContent = score ? '★'.repeat(score) : '暂无评级';
      stars.setAttribute('aria-label', score ? score + ' 星' : '暂无评级');
    }
    for (const field of view.querySelectorAll('input[name], select[name], textarea[name]')) {
      const prior = values[field.name];
      if (prior === undefined) continue;
      if (field.type === 'checkbox' || field.type === 'radio') {
        field.checked = prior.split('、').includes(field.value);
        continue;
      }
      field.value = prior;
    }
    const form = view.querySelector('form');
    const updateConditions = () => updateConditionalFields(view, data, form);
    form?.addEventListener('change', updateConditions);
    updateConditions();

    const start = view.querySelector('[name="createDate"]');
    const end = view.querySelector('[name="createEndDate"]');
    if (start && end) {
      const validateDates = () => {
        end.min = start.value;
        end.setCustomValidity(end.value && start.value && end.value <= start.value ? '结束时间必须晚于开始时间。' : '');
      };
      start.addEventListener('input', validateDates);
      end.addEventListener('input', validateDates);
      validateDates();
    }
    const deadline = view.querySelector('[name="createRegistrationEnd"]');
    if (deadline) deadline.max = values.createDate;
    const sponsorBy = view.querySelector('[name="createSponsorBy"]');
    if (sponsorBy) sponsorBy.max = values.createDate?.slice(0, 10) || '';
  }

  function captureForm(form) {
    const data = new FormData(form);
    const organizerForm = form.hasAttribute('data-organizer-form');
    for (const field of form.querySelectorAll(organizerForm ? '[name]' : '[name]:enabled')) {
      values[field.name] = data.getAll(field.name).map((value) => String(value).trim()).filter(Boolean).join('、');
    }
    if (current.name.startsWith('create')) {
      workingCreations.set(current.params.record, Object.fromEntries(
        Object.entries(values).filter(([name]) => name.startsWith('create'))
      ));
    }
  }

  function completeForm(form) {
    const submittedProvider = current.name === 'provider-form';
    if (form.hasAttribute('data-organizer-form') || submittedProvider || current.name === 'inquiry') {
      for (const field of form.querySelectorAll('input:not([type]), input[type="text"], textarea')) {
        field.value = field.value.trim();
      }
    }
    if (!form.reportValidity()) return;
    const missingProofs = [...form.querySelectorAll('[data-proof]:not([data-proof-ready], [hidden], [hidden] *)')];
    for (const proof of missingProofs) {
      proof.dataset.proofError = '';
      proof.querySelector('[data-proof-status]').textContent = '请添加示例材料后再提交';
    }
    if (missingProofs.length) {
      missingProofs[0].querySelector('[data-proof-toggle]').focus();
      return;
    }
    if (submittedProvider) {
      const category = current.params.category;
      const data = new FormData(form);
      records.provider.set(category, {
        name: data.get('providerName'), category: categories[category], status: 'pending',
        representative: data.get('providerRepresentative'),
        sponsorTypes: data.getAll('providerSupport'),
        params: 'category=' + category
      });
    } else {
      captureForm(form);
    }
    const submittedApplication = current.name === 'organizer-application';
    if (submittedApplication) organizerStatus = 'pending';
    navigate(form.dataset.formGo, form.dataset.params, submittedApplication || submittedProvider);
  }

  function render(scrollTop = 0) {
    const isHome = current.name === 'home';
    const isMainTab = mainTabs.has(current.name);
    home.hidden = !isHome;
    screenBody.hidden = isHome;
    backButton.hidden = isMainTab;
    mainTabBar.hidden = !isMainTab;
    for (const [name, button] of mainTabs) {
      if (name === current.name) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    const template = screens.get(current.name);
    screenTitle.textContent = isHome ? 'OpenGameJams' : template.dataset.title;
    if (!isHome) {
      if (current.name.startsWith('create')) {
        const recordId = current.params.record;
        const fields = current.name === 'create-result' ? records.creation.get(recordId)?.fields : workingCreations.get(recordId);
        for (const field of Object.keys(values)) if (field.startsWith('create')) delete values[field];
        values.createHost = values.organizerTeam || (values.organizerSubject === 'company' ? '企业发起人' : '个人发起人');
        Object.assign(values, fields);
      }
      screenBody.replaceChildren(template.content.cloneNode(true));
      populate(screenBody, current.params);
      const { scene, sceneCategory } = template.dataset;
      if (scene && (!sceneCategory || sceneCategory === current.params.category)) {
        const artwork = document.createElement('div');
        artwork.className = 'p-scene';
        artwork.dataset.scene = scene;
        artwork.setAttribute('aria-hidden', 'true');
        artwork.append(document.createElement('span'));
        screenBody.insertBefore(artwork, screenBody.querySelector(':scope > .p-screen-actions'));
      }
    }
    renderIcons();
    screenTitle.focus({ preventScroll: true });
    viewport.scrollTop = scrollTop;
  }

  function accessibleRoute(name, params) {
    if (name === 'roles' && !signedIn) return 'login';
    if (name === 'provider-form' || name === 'provider-result') {
      if (!signedIn) return 'login';
      return records.provider.has(params.category) ? 'provider-result' : 'provider-form';
    }
    if (!name.startsWith('create') && name !== 'organizer-application' && name !== 'organizer-status') return name;
    if (!signedIn) return 'login';
    if (organizerStatus === 'unverified') return 'organizer-application';
    if (organizerStatus === 'pending' || name === 'organizer-application') return 'organizer-status';
    return name;
  }

  function rememberMainTab() {
    if (mainTabs.has(current.name)) mainTabStates.set(current.name, { ...current, scrollTop: viewport.scrollTop });
  }

  function openMainTab(name, category) {
    rememberMainTab();
    const saved = mainTabStates.get(name);
    const params = name === 'directory' ? { category: category || saved?.params.category || 'sponsor' } : {};
    if (current.name === name && current.params.category === params.category) return;
    trail.length = 0;
    current = { name, params };
    render(saved?.params.category === params.category ? saved?.scrollTop : 0);
  }

  function navigate(target, params = '', replace = false) {
    const requested = Object.fromEntries(new URLSearchParams(params));
    const combined = { ...current.params, ...requested };
    const name = accessibleRoute(target, combined);
    if (mainTabs.has(name)) {
      openMainTab(name, combined.category);
      return;
    }
    if (!screens.has(name)) throw new Error('Unknown prototype screen: ' + name);
    rememberMainTab();
    if (name === 'inquiry-sent') {
      if (trail.at(-1)?.name === 'inquiry') trail.pop();
    } else if (!replace && current.name !== name) {
      trail.push({ ...current, scrollTop: viewport.scrollTop });
    }
    if (name === 'inquiry' && current.name === 'partner') {
      for (const field of ['inquiryName', 'inquiryNote', 'inquiryContact']) delete values[field];
    }
    if (name === 'login') combined.next = target === 'login' ? requested.next || 'roles' : target;
    if (name === 'create') {
      combined.record = requested.record || 'draft-' + ++creationSequence;
    }
    if (combined.partner && partners[combined.partner] && name === 'partner') {
      combined.category = requested.category || partners[combined.partner][1];
    }
    if (name === 'create-result' && !requested.record) {
      const record = combined.record;
      const submitted = combined.mode === 'submit';
      records.creation.set(record, {
        name: values.createName, status: submitted ? '待审核' : '草稿',
        route: submitted ? 'create-result' : 'create',
        params: new URLSearchParams({ record, mode: combined.mode }).toString(),
        fields: workingCreations.get(record)
      });
      if (submitted) {
        while (trail.at(-1)?.name.startsWith('create') && trail.at(-1).params.record === record) trail.pop();
      }
    }
    if (name === 'signup-result') {
      records.signup.set(combined.event + ':' + combined.role, {
        name: (events[combined.event] || events.shanghai).name,
        role: combined.role === 'audience' ? '观众报名' : '选手报名',
        params: new URLSearchParams({ event: combined.event || 'shanghai' }).toString()
      });
    }
    current = { name, params: combined };
    render();
  }

  function expandEvent(expandedEntry) {
    for (const entry of entries) {
      const selected = entry === expandedEntry;
      entry.querySelector('[data-event-toggle]').setAttribute('aria-expanded', String(selected));
      entry.querySelector('.event-detail').hidden = !selected;
    }
    renderIcons();
  }

  function renderIcons() {
    if (root.querySelector('i[data-lucide]:not([hidden] *)')) {
      globalThis.lucide?.createIcons?.({ attrs: { width: 20, height: 20 } });
    }
  }

  for (const entry of entries) {
    const event = new URLSearchParams(entry.querySelector('[data-go="event"]').dataset.params).get('event');
    populateCreditLogos(entry, bindings({ event }));
  }
  renderIcons();

  cityFilter.addEventListener('change', () => {
    const matching = entries.filter((entry) => cityFilter.value === '全国' || entry.dataset.city === cityFilter.value);
    for (const entry of entries) entry.hidden = !matching.includes(entry);
    expandEvent(matching[0]);
    eventCount.textContent = cityFilter.value + '，共 ' + matching.length + ' 场活动';
  });
  root.addEventListener('click', (event) => {
    const proofButton = event.target.closest('[data-proof-toggle]');
    if (proofButton) {
      const proof = proofButton.closest('[data-proof]');
      const ready = proof.toggleAttribute('data-proof-ready');
      proof.removeAttribute('data-proof-error');
      proof.querySelector('[data-proof-status]').textContent = ready ? '已添加示例材料' : '待添加';
      proofButton.textContent = ready ? '移除示例' : '添加示例';
      proofButton.setAttribute('aria-label', (ready ? '移除' : '添加') + proofLabels[proof.dataset.proof] + '示例');
      return;
    }
    const form = event.target.closest('button[type="submit"]')?.form;
    if (form?.hasAttribute('data-form-go')) {
      // The inline preview allows scripts but blocks native form submission.
      event.preventDefault();
      completeForm(form);
      return;
    }
    const element = event.target.closest('[data-main-tab], [data-go], [data-back], [data-event-toggle], [data-organizer-action], [data-account-action]');
    if (!element || !root.contains(element)) return;
    event.preventDefault();
    if (element.dataset.mainTab) {
      openMainTab(element.dataset.mainTab);
    } else if (element.hasAttribute('data-event-toggle')) {
      expandEvent(element.getAttribute('aria-expanded') === 'true' ? null : element.closest('.event-entry'));
    } else if (element.hasAttribute('data-back')) {
      const form = screenBody.querySelector('form[data-organizer-form]');
      if (form) captureForm(form);
      do {
        current = trail.pop() || { name: 'home', params: {} };
      } while (accessibleRoute(current.name, current.params) !== current.name || (current.name === 'login' && signedIn));
      render(current.scrollTop);
    } else if (element.dataset.accountAction === 'login') {
      signedIn = true;
      navigate(current.params.next || 'roles', '', true);
    } else if (element.dataset.accountAction === 'approve-provider') {
      records.provider.get(current.params.category).status = 'approved';
      render();
    } else if (element.dataset.organizerAction === 'approve' && organizerStatus === 'pending') {
      organizerStatus = 'approved';
      render();
    } else {
      navigate(element.dataset.go, element.dataset.params);
    }
  });
  root.addEventListener('submit', (event) => {
    const form = event.target.closest('form[data-form-go]');
    if (!form) return;
    event.preventDefault();
    completeForm(form);
  });
})();
