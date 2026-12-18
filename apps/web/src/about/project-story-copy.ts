import type { Locale } from '../i18n';

type Story = {
  title: [string, string];
  intro: string;
  views: [string, string][];
  edition: string;
  feature: string;
  text: string;
  poster: string;
  alt: string;
  clip: string;
  clipIntro: string;
  film: string;
  transcript: string;
  player: {
    play: string;
    pause: string;
    mute: string;
    unmute: string;
    start: string;
    end: string;
    reset: string;
    credit: string;
  };
  social: [string, string];
  friends: string;
  messages: string;
  feed: string;
  channels: [string, string, string, string];
  enlarge: string;
  close: string;
};
export const projectStory: Record<Locale, Story> = {
  'zh-CN': {
    title: ['把沿途的光，', '装订成册。'],
    intro: '同一组照片，可以写成一篇拍摄手记，做成一份影展提案，也可以在网页上办一场展览。',
    views: [
      ['图文与笔记', '图文混排，引用项目文档。'],
      ['表格与图表', '用公式统计选片，把图表放进报告。'],
      ['海报与演示', '设计展览海报，放映提案。'],
      ['网页设计', '分区排版，预览并导出 HTML。'],
    ],
    edition: '海岸影像志',
    feature: '天亮之前',
    text: '五点，潮水退到黑色礁石的背后。第一束光从山脊落下来，照亮了浪尖。',
    poster: '蓝调时刻',
    alt: '海岸影集与灯塔展览海报',
    clip: '视频剪辑',
    clipIntro: '在时间线上分割视频，调整音量，逐段添加字幕。拖动下方两端，预览选中的片段。',
    film: '海浪拍岸 · 播放位置',
    player: {
      play: '播放选段',
      pause: '暂停',
      mute: '静音',
      unmute: '开启声音',
      start: '片段起点',
      end: '片段终点',
      reset: '恢复全片',
      credit: '影像署名',
    },
    transcript: '黄昏，海浪漫过礁石再退下。现场海浪声，无人声。',
    social: ['一起出发，', '分享各自的视角。'],
    friends:
      '在社区遇到喜欢的摄影师，约一场外拍。群里商量路线，回来后把照片、短片和手记发到动态里。',
    messages: '群聊',
    feed: '社区动态',
    channels: ['消息', '联系人', '组队', '最新作品'],
    enlarge: '查看界面',
    close: '关闭',
  },
  'zh-TW': {
    title: ['把沿途的光，', '裝訂成冊。'],
    intro: '同一組照片，可以寫成一篇拍攝手記，做成一份影展提案，也可以在網頁上辦一場展覽。',
    views: [
      ['圖文與筆記', '圖文混排，引用專案文件。'],
      ['試算表與圖表', '用公式統計選片，把圖表放進報告。'],
      ['海報與簡報', '設計展覽海報，播放簡報。'],
      ['網頁設計', '分區排版，預覽並匯出 HTML。'],
    ],
    edition: '海岸影像誌',
    feature: '天亮之前',
    text: '五點，潮水退到黑色礁石的背後。第一束光從山脊落下來，照亮了浪尖。',
    poster: '藍調時刻',
    alt: '海岸影集與燈塔展覽海報',
    clip: '影片剪輯',
    clipIntro: '在時間軸上分割影片，調整音量，逐段加入字幕。拖曳下方兩端，預覽選取的片段。',
    film: '海浪拍岸 · 播放位置',
    player: {
      play: '播放選段',
      pause: '暫停',
      mute: '靜音',
      unmute: '開啟聲音',
      start: '片段起點',
      end: '片段終點',
      reset: '還原全片',
      credit: '影像署名',
    },
    transcript: '黃昏，海浪漫過礁石再退下。現場海浪聲，無人聲。',
    social: ['一起出發，', '分享各自的視角。'],
    friends:
      '在社群遇見喜歡的攝影師，約一場外拍。在群組討論路線，回來後把照片、短片和手記發到動態裡。',
    messages: '群組聊天',
    feed: '社群動態',
    channels: ['訊息', '聯絡人', '組隊', '最新作品'],
    enlarge: '查看介面',
    close: '關閉',
  },
  en: {
    title: ['A photograph.', 'A whole book.'],
    intro:
      'Pair your pictures with field notes and take your shortlist to the pitch. When the show opens, share the collection as a website.',
    views: [
      ['Documents & notes', 'Write beside your photos and reference other project documents.'],
      ['Sheets & charts', 'Count selections with formulas. Bring the chart into your report.'],
      ['Posters & slides', 'Design a key visual and bring images and charts into your pitch.'],
      ['Web design', 'Arrange sections, preview the mobile layout and export HTML.'],
    ],
    edition: 'Coast Journal',
    feature: 'Before dawn',
    text: 'At five the tide slips behind the rocks. The first light crosses the ridge and catches on the foam.',
    poster: 'Blue hour',
    alt: 'A coastal photo book and a lighthouse exhibition poster',
    clip: 'Video editing',
    clipIntro:
      'Split footage, adjust the sound and caption individual clips. Drag the handles below to preview a selection.',
    film: 'Waves at dusk · Playhead',
    player: {
      play: 'Play selection',
      pause: 'Pause',
      mute: 'Mute',
      unmute: 'Unmute',
      start: 'Clip start',
      end: 'Clip end',
      reset: 'Reset trim',
      credit: 'Film credits',
    },
    transcript: 'Waves break over a rock at dusk and retreat. Natural surf sounds, no speech.',
    social: ['One day out.', 'Many ways to see it.'],
    friends:
      'Meet photographers whose work you love. Plan a shoot in the group chat, then share your photos, short films and field notes.',
    messages: 'Group chat',
    feed: 'Community feed',
    channels: ['Messages', 'Contacts', 'Crews', 'Latest work'],
    enlarge: 'View screen',
    close: 'Close',
  },
};
