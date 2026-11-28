import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { videoPages, validVideoPages } from '../lib/video-pages.js';
import { videoIdIsValid } from '../lib/video-store.mjs';
import { hasAccess, redeemInvite, mintInvite } from './access.mjs';

function escapeHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function previewCaption(video, session, labels) {
  const status = video.syncPending ? '⏳ Изменения передаются на сайт' : statusLabels[video.status];
  const pages = ['Видео', ...labels];
  const warning = session.fields.sensitive ? 'да (сайт скроет обложку и покажет предупреждение)' : 'нет';
  const duration = video.duration ? formatDuration(video.duration) : null;
  const editor = video.updatedBy && video.updatedBy !== video.createdBy ? escapeHtml(video.updatedBy) : null;
  return `<b>${escapeHtml(status)}</b>\n\n<b>${escapeHtml(session.fields.title || 'Без названия')}</b>\n${escapeHtml(session.fields.summary || 'Без описания')}\n\n<b>Страницы:</b> ${escapeHtml(pages.join(', '))}\n<b>Предупреждение о кадрах операции:</b> ${warning}${duration ? `\n<b>Длительность:</b> ${duration}` : ''}\n\n<b>Загрузил:</b> ${escapeHtml(video.createdBy)}${editor ? `\n<b>Последнее изменение:</b> ${editor}` : ''}`;
}

const fields = (video) => ({ title: video.title, summary: video.summary, pages: [...video.pages], sensitive: video.sensitive });
const button = (text, callback_data) => ({ text, callback_data });
const menuActions = new Map([
  ['➕ Добавить видео', '/new'], ['🎬 Видео команды', '/videos'],
  ['📝 Продолжить', '/continue'], ['❓ Помощь', '/help'], ['✖️ Отменить', '/cancel'], ['👥 Пригласить', '/invite'],
]);
const mainMenu = {
  keyboard: [['➕ Добавить видео', '🎬 Видео команды'], ['📝 Продолжить', '❓ Помощь'], ['✖️ Отменить']],
  resize_keyboard: true, is_persistent: true,
  input_field_placeholder: 'Выберите действие или отправьте видео файлом',
};
const statusLabels = { queued: 'В очереди', processing: 'Обрабатывается', ready: 'Готов к публикации', failed: 'Ошибка обработки', published: 'Опубликован', unpublished: 'Снят с публикации' };
const documentHint = 'Отправьте видео документом: скрепка → Файл. Так Telegram передаст исходный файл без сжатия.';

export class VideoBot {
  constructor({ store, telegram, config }) { Object.assign(this, { store, telegram, config }); }
  send(chatId, text, keyboard, options) {
    const admin = this.config.adminUsers?.has(String(chatId));
    const menu = hasAccess(this.store, this.config, String(chatId))
      ? { ...mainMenu, keyboard: admin ? [...mainMenu.keyboard, ['👥 Пригласить']] : mainMenu.keyboard } : undefined;
    return this.telegram.send(chatId, text, keyboard ?? menu, options);
  }
  persist(userId, session) {
    const video = this.store.get(session.videoId);
    // Draft metadata survives navigating away or a restart. Published edits
    // stay in the participant's private session until Save is pressed.
    if (video && !['published', 'unpublished'].includes(video.status)
      && (video.editVersion || 0) === session.editVersion
      && JSON.stringify(fields(video)) !== JSON.stringify(session.fields)) {
      const updated = this.store.update(video.id, { ...session.fields, editVersion: session.editVersion + 1 });
      session.editVersion = updated.editVersion;
    }
    this.store.session(userId, session); return session;
  }
  async handle(update) {
    const callback = update.callback_query;
    const message = callback?.message || update.message;
    const user = callback?.from || message?.from;
    if (!message || !user || user.is_bot || message.chat.type !== 'private') return;
    const chatId = message.chat.id;
    const userId = String(user.id);
    if (message.text === '/id' && !callback) return this.send(chatId, `Ваш Telegram ID: ${userId}`);
    const invitation = !callback && message.text?.trim().match(/^\/start(?:@\w+)?\s+join_([A-Za-z0-9_-]{32})$/);
    if (invitation) {
      return this.send(chatId, redeemInvite(this.store, invitation[1], userId)
        ? 'Доступ открыт. Нажмите «➕ Добавить видео» или отправьте видео документом — скрепка → Файл.'
        : 'Приглашение недействительно, истекло или уже использовано. Попросите владельца дать новую ссылку.');
    }
    if (!hasAccess(this.store, this.config, userId)) {
      if (callback) await this.telegram.call('answerCallbackQuery', { callback_query_id: callback.id, text: 'Доступ закрыт' });
      else await this.send(chatId, 'Доступ к управлению видео закрыт. Попросите владельца добавить ваш Telegram ID. Узнать его: /id');
      return;
    }
    if (callback) {
      await this.telegram.call('answerCallbackQuery', { callback_query_id: callback.id });
      return this.callback(userId, chatId, callback);
    }
    const text = message.text?.trim();
    const command = menuActions.get(text) || text?.split(/\s/)[0].split('@')[0];
    if (command === '/invite') return this.invite(userId, chatId);
    if (command === '/start' || command === '/help') return this.help(chatId);
    if (command === '/cancel') {
      this.store.session(userId, null);
      return this.send(chatId, 'Текущие изменения отменены. Опубликованные видео остаются на сайте. Выберите действие кнопкой внизу.');
    }
    if (command === '/videos') return this.list(chatId, 0);
    if (command === '/new') {
      if (this.store.session(userId)) return this.send(chatId, 'Нажмите «📝 Продолжить», чтобы завершить черновик, или «✖️ Отменить», чтобы начать заново.');
      return this.send(chatId, documentHint);
    }
    if (command === '/continue') return this.resume(userId, chatId);
    if (message.video || message.animation || message.video_note) return this.send(chatId, documentHint);
    if (message.document) return this.document(userId, chatId, message);
    const session = this.store.session(userId);
    if (!session) return this.send(chatId, documentHint);
    if (session.step === 'title') {
      if (!text || text.startsWith('/') || text.length > 150) return this.send(chatId, 'Введите название от 1 до 150 символов.');
      session.fields.title = text;
      session.step = session.returnTo || 'summary';
      delete session.returnTo;
    } else if (session.step === 'summary') {
      if (!text || (text.startsWith('/') && text !== '/skip') || text.length > 1500) return this.send(chatId, 'Введите описание до 1500 символов или /skip, чтобы оставить его пустым.');
      session.fields.summary = text === '/skip' ? '' : text;
      session.step = session.returnTo || 'pages';
      delete session.returnTo;
    } else return this.resume(userId, chatId);
    this.persist(userId, session);
    return this.resume(userId, chatId);
  }
  invite(userId, chatId) {
    if (!this.config.adminUsers?.has(String(userId))) {
      return this.send(chatId, 'Создавать приглашения может только владелец бота.');
    }
    const token = mintInvite(this.store, { uses: 1, days: 7 });
    const link = `https://t.me/drmarkaryanbot?start=join_${token}`;
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent('Приглашение в видеоредактор Маркаряна. Откройте ссылку и нажмите «Запустить».')}`;
    return this.send(chatId, `Ссылка для одного участника, действует 7 дней:\n\n${link}\n\nПерешлите её клиенту или нажмите «Поделиться ссылкой». Клиенту нужно открыть ссылку и нажать «Запустить». Он получит доступ к загрузке и управлению видео всей команды, без права приглашать других. Для следующего участника создайте новую ссылку.`, [
      [{ text: '📤 Поделиться ссылкой', url: shareUrl }],
    ]);
  }
  help(chatId) {
    const limit = Math.floor(this.config.maxBytes / 1_000_000);
    return this.send(chatId, `Видеоредактор Маркаряна

Здесь можно добавить видео на сайт dr-markaryan.ru, изменить его оформление или снять с публикации. Управление — кнопками под полем сообщения.

КАК ДОБАВИТЬ ВИДЕО

1. Нажмите «➕ Добавить видео».
В Telegram нажмите скрепку → «Файл» и выберите ролик. Названия пунктов могут немного отличаться на телефоне и компьютере. Видео должно прийти файлом с названием, а не обычным видеосообщением из галереи.

Лимит одного файла сейчас: ${limit} МБ. Поддерживаются MP4, MOV, M4V, MKV, WebM и AVI. Если ролик больше лимита, сначала уменьшите его размер и отправьте заново.

2. Введите название.
До 150 символов. Например: «Как подготовиться к колоноскопии».

3. Введите описание.
До 1500 символов: кратко расскажите, что зритель узнает из видео. Чтобы оставить описание пустым, отправьте /skip.

4. Выберите страницы сайта.
Раздел «Видео» включён автоматически. Дополнительно отметьте нужные разделы и услуги: повторное нажатие снимает отметку. Можно выбрать несколько страниц, все сразу или ни одной дополнительной. Затем нажмите «Готово».

5. Ответьте, есть ли кадры операции.
Если да — выберите предупреждение. Сайт скроет обложку и предупредит зрителя перед просмотром.

6. Проверьте предпросмотр.
Бот обработает ролик и подготовит обложку. Это может занять несколько минут. Оформление можно заполнять во время обработки. Если ролик ещё не готов, дождитесь уведомления и нажмите «Проверить готовность» или «📝 Продолжить».

7. Опубликуйте.
Проверьте название, описание, страницы и предупреждение. Всё можно поправить кнопками. Нажмите «🚀 Опубликовать», затем подтвердите публикацию. Дождитесь сообщения со ссылками: оно означает, что сайт принял видео. До подтверждения ролик остаётся черновиком.

КАК ИЗМЕНИТЬ ИЛИ УБРАТЬ ВИДЕО

«🎬 Видео команды» → выберите ролик. Измените нужные поля, нажмите «💾 Сохранить изменения» и подтвердите. Чтобы убрать ролик со всех страниц сайта, нажмите «⏸ Снять с публикации» и подтвердите. Позже его можно опубликовать снова.

ЕСЛИ ПРЕРВАЛИСЬ ИЛИ ВОЗНИКЛА ОШИБКА

• «📝 Продолжить» — вернуться к текущему черновику.
• «✖️ Отменить» — закрыть текущие изменения; уже опубликованные видео останутся на сайте. Сохранённый ролик можно найти в «🎬 Видео команды».
• При ошибке обработки откройте ролик и нажмите «🔄 Повторить обработку».
• Если нет сообщения со ссылками, публикация ещё не подтверждена. Не отправляйте тот же ролик повторно: проверьте его в списке команды.

Доступ есть только у приглашённых участников. В «🎬 Видео команды» видны ролики всей команды. Перед изменением чужого ролика согласуйте правки с коллегами.

«❓ Помощь» всегда открывает эту инструкцию и не сбрасывает черновик.${this.config.adminUsers?.has(String(chatId)) ? '\n\nПРИГЛАСИТЬ УЧАСТНИКА\n\nНажмите «👥 Пригласить» и отправьте полученную ссылку клиенту. Каждая ссылка действует 7 дней и открывает доступ одному человеку. Приглашённый сможет управлять видео всей команды.' : ''}`);
  }
  async document(userId, chatId, message) {
    const document = message.document;
    if (!/\.(mp4|mov|m4v|mkv|webm|avi)$/i.test(document.file_name || '')) return this.send(chatId, 'Нужен видеофайл MP4, MOV, M4V, MKV, WebM или AVI, отправленный документом.');
    if (!Number.isSafeInteger(document.file_size) || document.file_size < 1 || document.file_size > this.config.maxBytes) {
      return this.send(chatId, `Файл слишком большой или размер не указан. Лимит: ${Math.floor(this.config.maxBytes / 1_000_000)} МБ.`);
    }
    const sourceKey = `${chatId}:${message.message_id}`;
    const existing = this.store.list().find((video) => video.sourceKey === sourceKey);
    if (existing) return; // Redelivered update, already accepted.
    if (this.store.session(userId)) return this.send(chatId, 'У вас уже есть черновик. Нажмите «📝 Продолжить» или «✖️ Отменить» перед новым файлом.');
    const video = this.store.create({ actor: userId, fileId: document.file_id, fileSize: document.file_size,
      filename: document.file_name, sourceKey, chatId });
    this.open(userId, video, 'title');
    return this.send(chatId, 'Файл принят в обработку. Как назвать видео? Введите название до 150 символов.');
  }
  open(userId, video, step = 'preview') {
    return this.persist(userId, { videoId: video.id, nonce: randomBytes(5).toString('hex'), step,
      editVersion: video.editVersion || 0, fields: fields(video) });
  }
  async list(chatId, page) {
    const videos = this.store.list().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    page = Math.min(Math.max(0, page), Math.max(0, Math.ceil(videos.length / 8) - 1));
    if (!videos.length) return this.send(chatId, `Видео пока нет.\n\n${documentHint}`);
    const keyboard = videos.slice(page * 8, page * 8 + 8).map((video) => [button(
      `${statusLabels[video.status]}: ${(video.title || video.filename).slice(0, 45)}`, `open:${video.id}`)]);
    const navigation = [];
    if (page > 0) navigation.push(button('Назад', `list:${page - 1}`));
    if ((page + 1) * 8 < videos.length) navigation.push(button('Далее', `list:${page + 1}`));
    if (navigation.length) keyboard.push(navigation);
    return this.send(chatId, `Видео команды · страница ${page + 1}\nВыберите ролик для просмотра и редактирования.`, keyboard);
  }
  async resume(userId, chatId) {
    const session = this.store.session(userId);
    if (!session) return this.send(chatId, `Текущего черновика нет. Нажмите «🎬 Видео команды», чтобы открыть список.\n\n${documentHint}`);
    if (session.step === 'title') return this.send(chatId, 'Введите название видео до 150 символов.');
    if (session.step === 'summary') return this.send(chatId, 'Введите описание до 1500 символов или /skip.');
    if (session.step === 'pages') return this.pages(chatId, session);
    if (session.step === 'sensitive') return this.send(chatId, 'Есть ли в ролике кадры операции? При ответе «Да» сайт скроет обложку и покажет предупреждение перед просмотром.', [
      [button('Да, нужно предупреждение', `s:${session.nonce}:yes`)], [button('Нет', `s:${session.nonce}:no`)],
    ]);
    return this.preview(chatId, session);
  }
  pageKeyboard(session) {
    const n = session.nonce;
    const checked = (slug) => session.fields.pages.includes(slug) ? '☑' : '☐';
    const rows = videoPages.map(({ slug, label }) => [button(`${checked(slug)} ${label}`, `s:${n}:page:${slug}`)]);
    rows.push([button('☑ Выбрать всё', `s:${n}:selectAll`), button('☐ Снять все разделы', `s:${n}:clearAll`)]);
    rows.push([button('Готово', `s:${n}:done`)]);
    return rows;
  }
  pages(chatId, session) {
    return this.send(chatId, 'Страница «Видео» добавляется автоматически и не может быть отключена. Отметьте дополнительные разделы или услуги, куда ещё нужно разместить ролик.', this.pageKeyboard(session));
  }
  previewKeyboard(session, video) {
    const n = session.nonce;
    const keyboard = [];
    if (['ready', 'published', 'unpublished'].includes(video.status) && session.fields.title.trim()) {
      keyboard.push([button(video.status === 'published' ? '💾 Сохранить изменения' : '🚀 Опубликовать', `s:${n}:publish`)]);
    }
    keyboard.push([button('✏️ Название', `s:${n}:title`), button('✏️ Описание', `s:${n}:summary`)]);
    keyboard.push([button('📄 Страницы', `s:${n}:pages`), button('⚠️ Предупреждение', `s:${n}:sensitive`)]);
    if (video.status === 'published') keyboard.push([button('⏸ Снять с публикации', `s:${n}:unpublish`)]);
    if (video.status === 'failed') keyboard.push([button('🔄 Повторить обработку', `s:${n}:retry`)]);
    if (!['ready', 'published', 'unpublished'].includes(video.status) && video.status !== 'failed') {
      keyboard.push([button('🔄 Проверить готовность', `s:${n}:refresh`)]);
    }
    return keyboard;
  }
  async preview(chatId, session) {
    const video = this.store.get(session.videoId);
    if (!video) return this.send(chatId, 'Видео не найдено. /cancel — начать заново.');
    const labels = videoPages.filter(({ slug }) => session.fields.pages.includes(slug)).map(({ label }) => label);
    const keyboard = this.previewKeyboard(session, video);
    const caption = previewCaption(video, session, labels);
    const ready = ['ready', 'published', 'unpublished'].includes(video.status);
    if (ready) {
      try {
        if (caption.length <= 1024) {
          await this.telegram.photo(chatId, path.join(this.config.directory, video.id, 'preview.jpg'), caption, keyboard);
          return;
        }
        await this.telegram.photo(chatId, path.join(this.config.directory, video.id, 'preview.jpg'));
      } catch { /* Text preview remains usable if sending the cover fails. */ }
    }
    return this.send(chatId, caption, keyboard, { parse_mode: 'HTML' });
  }
  confirmPublish(chatId, session) {
    const video = this.store.get(session.videoId);
    const labels = videoPages.filter(({ slug }) => session.fields.pages.includes(slug)).map(({ label }) => label);
    const action = video.status === 'published' ? 'сохранить изменения' : 'опубликовать';
    const confirmText = video.status === 'published' ? 'Сохранить' : 'Опубликовать';
    const labelsText = labels.length ? ', ' + labels.join(', ') : '';
    const text = `Вы уверены, что хотите <b>${action}</b> это видео?\n\n<b>${escapeHtml(session.fields.title || 'Без названия')}</b>\n<b>Страницы:</b> Видео${escapeHtml(labelsText)}\n<b>Предупреждение:</b> ${session.fields.sensitive ? 'да' : 'нет'}`;
    const keyboard = [
      [button(`✅ ${confirmText}`, `s:${session.nonce}:confirm`)],
      [button('✏️ Редактировать', `s:${session.nonce}:back`), button('❌ Отмена', `s:${session.nonce}:cancel`)],
    ];
    return this.send(chatId, text, keyboard, { parse_mode: 'HTML' });
  }
  async callback(userId, chatId, callback) {
    const data = callback.data || '';
    if (/^list:\d{1,6}$/.test(data)) return this.list(chatId, Number(data.split(':')[1]));
    if (data.startsWith('open:')) {
      const id = data.slice(5);
      const video = videoIdIsValid(id) && this.store.get(id);
      if (!video) return this.send(chatId, 'Видео не найдено.');
      const current = this.store.session(userId);
      if (current?.videoId === id && current.editVersion === (video.editVersion || 0)) return this.resume(userId, chatId);
      const session = this.open(userId, video, video.title ? 'preview' : 'title');
      return this.resume(userId, chatId, session);
    }
    const [, nonce, action, slug] = data.split(':');
    const session = this.store.session(userId);
    if (!data.startsWith('s:') || !session || nonce !== session.nonce) return this.send(chatId, 'Эта карточка устарела. /continue — открыть текущую, /videos — выбрать видео.');
    if ((action === 'selectAll' || action === 'clearAll') && session.step === 'pages') {
      session.fields.pages = action === 'selectAll' ? validVideoPages(videoPages.map(({ slug: s }) => s)) : [];
      this.persist(userId, session);
      try {
        return await this.telegram.call('editMessageReplyMarkup', { chat_id: chatId, message_id: callback.message.message_id,
          reply_markup: { inline_keyboard: this.pageKeyboard(session) } });
      } catch { return this.pages(chatId, session); }
    }
    if (action === 'page' && session.step === 'pages') {
      session.fields.pages = validVideoPages(session.fields.pages.includes(slug)
        ? session.fields.pages.filter((page) => page !== slug) : [...session.fields.pages, slug]);
      this.persist(userId, session);
      try {
        return await this.telegram.call('editMessageReplyMarkup', { chat_id: chatId, message_id: callback.message.message_id,
          reply_markup: { inline_keyboard: this.pageKeyboard(session) } });
      } catch { return this.pages(chatId, session); }
    }
    if (action === 'done' && session.step === 'pages') {
      session.step = session.returnTo || 'sensitive'; delete session.returnTo;
    } else if (['yes', 'no'].includes(action) && session.step === 'sensitive') {
      session.fields.sensitive = action === 'yes'; session.step = 'preview'; delete session.returnTo;
    } else if (['title', 'summary', 'pages', 'sensitive'].includes(action) && session.step === 'preview') {
      session.step = action; session.returnTo = 'preview';
    } else if (action === 'refresh' && session.step === 'preview') {
      // Re-read processing status without changing the draft.
    } else if (action === 'publish' && session.step === 'preview') {
      if (this.config.publishEnabled === false) return this.send(chatId, 'Публикация пока не подключена к серверу сайта. Черновик сохранён.');
      const video = this.store.get(session.videoId);
      if ((video.editVersion || 0) !== session.editVersion) return this.conflict(chatId);
      if (!['ready', 'published', 'unpublished'].includes(video.status)) return this.send(chatId, 'Сначала дождитесь завершения обработки. /continue — проверить готовность.');
      if (!session.fields.title.trim()) return this.send(chatId, 'Сначала укажите название.');
      session.step = 'confirmPublish'; session.returnTo = 'preview';
      this.persist(userId, session);
      return this.confirmPublish(chatId, session);
    } else if (action === 'confirm' && session.step === 'confirmPublish') {
      return this.publish(userId, chatId, session);
    } else if ((action === 'back' || action === 'cancel') && session.step === 'confirmPublish') {
      session.step = session.returnTo || 'preview'; delete session.returnTo;
      this.persist(userId, session);
      return this.resume(userId, chatId);
    } else if (action === 'unpublish' && session.step === 'preview') {
      session.step = 'confirmHide'; this.persist(userId, session);
      return this.send(chatId, 'Снять видео со всех страниц сайта?', [[button('Да, снять', `s:${nonce}:hide`), button('Оставить', `s:${nonce}:keep`)]]);
    } else if (action === 'keep' && session.step === 'confirmHide') session.step = 'preview';
    else if (action === 'hide' && session.step === 'confirmHide') {
      const video = this.store.get(session.videoId);
      if ((video.editVersion || 0) !== session.editVersion) return this.conflict(chatId);
      const updated = this.store.update(video.id, { status: 'unpublished', updatedBy: userId, updatedAt: new Date().toISOString(), editVersion: session.editVersion + 1,
        ...(this.config.remote ? { syncPending: true, syncChatId: chatId } : {}) }, video.version);
      this.open(userId, updated);
      return this.send(chatId, this.config.remote ? 'Передаю снятие публикации на сайт. Сообщу, когда он подтвердит изменение.' : 'Видео снято со всех страниц сайта. Вернуть его можно через /videos.');
    } else if (action === 'retry' && session.step === 'preview') {
      const video = this.store.get(session.videoId);
      if (video.status === 'failed') this.store.update(video.id, { status: 'queued' }, video.version);
    } else return this.send(chatId, 'Откройте текущий шаг через /continue.');
    this.persist(userId, session);
    return this.resume(userId, chatId);
  }
  conflict(chatId) { return this.send(chatId, 'Другой участник уже изменил этот ролик. Откройте актуальную версию через /videos перед сохранением.'); }
  async publish(userId, chatId, session) {
    if (this.config.publishEnabled === false) return this.send(chatId, 'Публикация пока не подключена к серверу сайта. Черновик сохранён.');
    const video = this.store.get(session.videoId);
    if ((video.editVersion || 0) !== session.editVersion) return this.conflict(chatId);
    if (!['ready', 'published', 'unpublished'].includes(video.status)) return this.send(chatId, 'Сначала дождитесь завершения обработки. /continue — проверить готовность.');
    if (!session.fields.title.trim()) return this.send(chatId, 'Сначала укажите название.');
    const pages = validVideoPages(session.fields.pages);
    this.store.update(video.id, { ...session.fields, pages, status: 'published', updatedBy: userId,
      updatedAt: new Date().toISOString(), publishedAt: video.publishedAt || new Date().toISOString(), editVersion: session.editVersion + 1,
      ...(this.config.remote ? { syncPending: true, syncChatId: chatId } : {}) }, video.version);
    this.store.session(userId, null);
    if (this.config.remote) return this.send(chatId, 'Передаю видео и изменения на сайт. Пришлю ссылки после подтверждения публикации.');
    const links = [`${this.config.siteUrl}/video#video-${video.id}`,
      ...videoPages.filter(({ slug }) => pages.includes(slug)).map(({ href }) => `${this.config.siteUrl}${href}#video-${video.id}`)];
    return this.send(chatId, `Готово! Видео опубликовано.\n\n${links.join('\n')}\n\n/videos — управление видео`);
  }
}
