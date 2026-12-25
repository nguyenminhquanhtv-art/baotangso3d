import {
  GalleryPainting,
  LedMarqueeFontFamily,
  MuseumExhibit,
  MuseumSettings,
} from '../types/museum';

export const DEFAULT_LED_MARQUEE_FONT_FAMILY: LedMarqueeFontFamily = 'sans';
export const DEFAULT_LED_MARQUEE_FONT_SIZE = 168;
export const MIN_LED_MARQUEE_FONT_SIZE = 64;
export const MAX_LED_MARQUEE_FONT_SIZE = 260;

export const LED_MARQUEE_FONT_OPTIONS: Array<{
  value: LedMarqueeFontFamily;
  label: string;
  cssFamily: string;
  weight: string;
}> = [
  {
    value: 'sans',
    label: 'Plus Jakarta Sans (Hiện đại · Mặc định)',
    cssFamily: '"Plus Jakarta Sans", "Segoe UI", Arial, sans-serif',
    weight: '800',
  },
  {
    value: 'oswald',
    label: 'Oswald (Chữ LED cao gọn · Đậm nổi bật)',
    cssFamily: '"Oswald", "Arial Narrow", Arial, sans-serif',
    weight: '700',
  },
  {
    value: 'arial-black',
    label: 'Arial Black (Siêu đậm · Cổ điển)',
    cssFamily: '"Arial Black", "Segoe UI", Arial, sans-serif',
    weight: '900',
  },
  {
    value: 'serif',
    label: 'Cormorant Garamond (Trang trọng · Có chân)',
    cssFamily: '"Cormorant Garamond", "Times New Roman", Georgia, serif',
    weight: '700',
  },
  {
    value: 'times',
    label: 'Times New Roman (Báo chí cổ điển)',
    cssFamily: '"Times New Roman", Georgia, serif',
    weight: '700',
  },
  {
    value: 'mono',
    label: 'JetBrains Mono (Ma trận LED vuông)',
    cssFamily: '"JetBrains Mono", "Courier New", monospace',
    weight: '700',
  },
];

export function sanitizeLedMarqueeFontFamily(raw: unknown): LedMarqueeFontFamily {
  const val = String(raw || '').trim();
  const matched = LED_MARQUEE_FONT_OPTIONS.find((opt) => opt.value === val);
  return matched ? matched.value : DEFAULT_LED_MARQUEE_FONT_FAMILY;
}

export function clampLedMarqueeFontSize(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_LED_MARQUEE_FONT_SIZE;
  return Math.max(MIN_LED_MARQUEE_FONT_SIZE, Math.min(MAX_LED_MARQUEE_FONT_SIZE, Math.round(num)));
}

export function resolveLedMarqueeFontSpec(raw: unknown): {
  cssFamily: string;
  weight: string;
} {
  const safe = sanitizeLedMarqueeFontFamily(raw);
  const found = LED_MARQUEE_FONT_OPTIONS.find((opt) => opt.value === safe);
  return found
    ? { cssFamily: found.cssFamily, weight: found.weight }
    : { cssFamily: '"Plus Jakarta Sans", "Segoe UI", Arial, sans-serif', weight: '800' };
}

export const HERO_MUSEUM_IMAGE = '/src/assets/images/hero_museum_hall_1795693870732.jpg';

export const DEFAULT_PAINTINGS: GalleryPainting[] = [
  {
    title: 'Trường quay Truyền hình Sài Gòn 1975',
    artist: 'Tư liệu Lưu trữ HTV',
    year: '1975',
    caption: 'Tư liệu tranh sơn dầu mô tả không khí ghi hình trực tiếp tại trường quay truyền hình đầu tiên tại TP. Hồ Chí Minh.',
    imageUrl: '/src/assets/images/painting_studio_saigon_1795693869775.jpg',
    driveFileId: '',
  },
  {
    title: 'Tháp Phát sóng Sài Gòn lúc Hoàng hôn',
    artist: 'Tư liệu Lưu trữ HTV',
    year: '1978',
    caption: 'Biểu tượng truyền dẫn sóng phát thanh và truyền hình vươn cao trên bầu trời Thành phố Hồ Chí Minh.',
    imageUrl: '/src/assets/images/painting_transmission_tower_1795693870224.jpg',
    driveFileId: '',
  },
  {
    title: 'Bàn Trộn Âm thanh Đèn Điện tử',
    artist: 'Phòng Kỹ thuật Phát thanh',
    year: '1972',
    caption: 'Phòng điều khiển âm thanh phát thanh với các đèn điện tử phát sáng ấm áp và đồng hồ VU đồng thau.',
    imageUrl: '/src/assets/images/painting_broadcast_console_1795693869707.jpg',
    driveFileId: '',
  },
  {
    title: 'Đại sảnh Trưng bày Di sản HTV',
    artist: 'Ban Quản lý Bảo tàng HTV',
    year: '2025',
    caption: 'Không gian lưu giữ những chứng nhân lịch sử của ngành phát thanh và truyền hình miền Nam.',
    imageUrl: HERO_MUSEUM_IMAGE,
    driveFileId: '',
  },
];

export const DEFAULT_LOBBY_HISTORY_PAINTINGS: GalleryPainting[] = [
  {
    title: 'Buổi Phát sóng Truyền hình Đầu tiên tại Sài Gòn',
    artist: 'Tư liệu Lịch sử Truyền hình HTV',
    year: '1966 – 1975',
    caption: 'Cột mốc khai sinh truyền hình miền Nam với những buổi phát sóng thử nghiệm đầu tiên trên băng tần truyền hình đen trắng.',
    imageUrl: '/src/assets/images/painting_studio_saigon_1795693869775.jpg',
    driveFileId: '',
  },
  {
    title: 'Tháp Ăng-ten Phát sóng Trung tâm Sài Gòn',
    artist: 'Tư liệu Lưu trữ HTV',
    year: '1978',
    caption: 'Cánh sóng phát thanh và truyền hình từ tháp phát sóng trung tâm lan tỏa khắp TP. Hồ Chí Minh và các tỉnh phía Nam.',
    imageUrl: '/src/assets/images/painting_transmission_tower_1795693870224.jpg',
    driveFileId: '',
  },
  {
    title: 'Phòng Điều khiển & Bàn Trộn Tín hiệu Analog',
    artist: 'Phòng Kỹ thuật Phát thanh – Truyền hình',
    year: '1972',
    caption: 'Hệ thống bàn trộn đèn điện tử và đồng hồ VU đo mức âm thanh chuẩn phòng thu trong các chương trình thời sự trực tiếp.',
    imageUrl: '/src/assets/images/painting_broadcast_console_1795693869707.jpg',
    driveFileId: '',
  },
  {
    title: 'Kỷ nguyên Máy quay Trường quay Studio Pye Mk V',
    artist: 'Ban Kỹ thuật Trường quay HTV',
    year: '1974',
    caption: 'Những chiếc máy quay ống thu hình Image Orthicon tháp 3 ống kính đã ghi lại biết bao sự kiện trọng đại của Thành phố.',
    imageUrl: '/src/assets/images/exhibit_broadcast_camera_1795693871804.jpg',
    driveFileId: '',
  },
  {
    title: 'Giọng đọc Vàng & Micro Ribbon Cổ điển',
    artist: 'Ban Phát thanh – Truyền hình HTV',
    year: '1968',
    caption: 'Micro ruy-băng RCA 77-DX góp phần tạo nên âm sắc trầm ấm đặc trưng cho các phát thanh viên thời kỳ đầu.',
    imageUrl: '/src/assets/images/exhibit_ribbon_microphone_1795693870829.jpg',
    driveFileId: '',
  },
  {
    title: 'Kho Băng Từ & Tư liệu Phóng sự Lịch sử',
    artist: 'Trung tâm Lưu trữ Tư liệu HTV',
    year: '1972',
    caption: 'Hàng nghìn cuộn băng cối Ampex lưu giữ những thước phim, âm thanh quý giá qua nhiều thập kỷ phát triển truyền hình.',
    imageUrl: '/src/assets/images/exhibit_reel_recorder_1795693870979.jpg',
    driveFileId: '',
  },
  {
    title: 'Chuyển mình Truyền hình Màu & Không gian Số HTV',
    artist: 'Ban Quản lý Bảo tàng Số HTV',
    year: '1986 – Nay',
    caption: 'Hành trình từ truyền hình đen trắng, truyền hình màu PAL/SECAM đến phát sóng HD, 4K và bảo tàng số tương tác 3D.',
    imageUrl: HERO_MUSEUM_IMAGE,
    driveFileId: '',
  },
];

export const DEFAULT_MUSEUM_SETTINGS: MuseumSettings = {
  siteTitle: 'Bảo tàng Thiết bị Cổ HTV',
  siteSubtitle: 'Đài Phát thanh & Truyền hình Thành phố Hồ Chí Minh',
  logoUrl: '',
  logoDriveId: '',
  lobbyPlaqueTitle: 'BẢO TÀNG SỐ HTV',
  lobbyPlaqueSubtitle: 'Đài Phát thanh & Truyền hình Thành phố Hồ Chí Minh',
  leftHallTitle: 'Phòng Triển lãm Tranh',
  rightHallTitle: 'Phòng Triển lãm Thiết bị Truyền hình Cổ',
  guestbookHallTitle: 'Phòng ảnh khách tham quan',
  guestbookInviteText: 'MỜI BẠN THAM GIA CHỤP HÌNH LƯU NIỆM CÙNG VỚI BẢO TÀNG',
  heroTitle: 'Lưu giữ ký ức phát thanh và truyền hình Sài Gòn',
  heroDescription:
    'Khám phá bộ sưu tập thiết bị ghi hình, thu thanh và truyền dẫn cổ điển của Đài Phát thanh & Truyền hình TP. Hồ Chí Minh trong phòng trưng bày 3D tương tác 360 độ.',
  heroImageUrl: HERO_MUSEUM_IMAGE,
  heritageEyebrow: '01. Di sản kỹ thuật truyền hình',
  heritageTitle: 'Từ những thước phim truyền hình đầu tiên đến không gian số 3D',
  heritageDescription:
    'Mỗi máy quay trường quay, micro ruy-băng hay đầu băng từ từng phục vụ tại Đài Phát thanh và Truyền hình TP. Hồ Chí Minh đều được số hóa thành mô hình 3D chuẩn GLB, đặt trên bệ đá cẩm thạch giữa vòng tròn tranh tư liệu lịch sử để thế hệ trẻ hôm nay có thể xoay ngắm từng chi tiết cơ khí.',
  footerText: 'Bảo tàng Thiết bị Cổ HTV · Đài Phát thanh & Truyền hình Thành phố Hồ Chí Minh',
  primaryColor: '#C89D54',
  accentColor: '#8B261D',
  backgroundColor: '#12100E',
  themeMode: 'classical-dark',
  seasonalTheme: 'none',
  tetFlowerType: 'mai',
  noelGreeting: 'Giáng Sinh An Lành · Merry Christmas',
  tetGreeting: 'Chúc Mừng Năm Mới · An Khang Thịnh Vượng',
  tetCoupletLeft: 'Tân niên hạnh phúc bình an tiến',
  tetCoupletRight: 'Xuân nhật vinh hoa phú quý lai',
  bgMusicUrl: '',
  bgMusicTitle: 'Giai điệu Phát thanh Cổ điển (Nhạc nền Bảo tàng)',
  bgMusicDriveId: '',
  introVideoEnabled: true,
  introVideoUrl: '',
  introVideoDriveId: '',
  introVideoTitle: 'Video Mở màn Bảo tàng Số 3D HTV',
  lobbyTvVideoUrl: '',
  lobbyTvVideoDriveId: '',
  lobbyTvVideoTitle: 'Phim Giới thiệu Bảo tàng Số HTV',
  lobbyTvIdleMessage: 'Chào mừng bạn đến tham quan bảo tàng số HTV',
  lobbyTvVisible: true,
  lobbyLedMarqueeEnabled: true,
  lobbyLedMarqueeText:
    'CHÀO MỪNG QUÝ KHÁCH ĐẾN VỚI BẢO TÀNG SỐ HTV · ĐÀI PHÁT THANH & TRUYỀN HÌNH TP. HỒ CHÍ MINH · LƯU GIỮ DI SẢN PHÁT THANH & TRUYỀN HÌNH',
  lobbyLedMarqueeFontFamily: DEFAULT_LED_MARQUEE_FONT_FAMILY,
  lobbyLedMarqueeFontSize: DEFAULT_LED_MARQUEE_FONT_SIZE,
  lightingPreset: 'antique-spot',
  lightingExposure: 0.78,
  lightingKeyIntensity: 0.95,
  lightingAmbientIntensity: 0.24,
  lightingWarmth: 'warm-tungsten',
  vitrineLightingPreset: 'vitrine-pinspot',
  vitrineSpotIntensity: 0.55,
  vitrineModelReflection: 0.18,
  vitrineInnerFill: 0.14,
  vitrineGlassOpacity: 0.08,
  vitrineWarmth: 'warm-tungsten',
  maintenanceMode: false,
  maintenanceMessage: 'Bảo tàng đang trong thời gian bảo trì, vui lòng quay lại sau thời gian bảo trì',
  driveFolderId: '',
  customFieldDefs: [
    { key: 'year_commissioned', label: 'Năm đưa vào sử dụng' },
    { key: 'origin_studio', label: 'Đơn vị sử dụng tại Đài' },
    { key: 'condition_status', label: 'Tình trạng bảo tồn' },
  ],
  defaultPaintings: DEFAULT_PAINTINGS,
  artGalleryPaintings: DEFAULT_PAINTINGS,
  lobbyHistoryPaintings: DEFAULT_LOBBY_HISTORY_PAINTINGS,
  lobbyVitrineExhibitIds: [],
  textStyles: {},
};

export const DEFAULT_EXHIBITS: MuseumExhibit[] = [
  {
    id: 'htv-pye-camera-1974',
    title: 'Máy quay Truyền hình Studio Pye Mk V',
    accessionCode: 'HTV-TV-1974-01',
    category: 'Truyền hình',
    era: 'Thập niên 1970',
    manufacturer: 'Pye TVT Cambridge',
    description:
      'Dòng máy quay trường quay sử dụng ống thu hình Image Orthicon kinh điển với mâm xoay 3 ống kính quang học. Thiết bị từng đảm nhiệm ghi hình các bản tin thời sự và chương trình nghệ thuật đầu tiên của Đài Truyền hình TP. Hồ Chí Minh.',
    thumbnailUrl: '/src/assets/images/exhibit_broadcast_camera_1795693871804.jpg',
    thumbnailDriveId: '',
    glbUrl: '',
    glbDriveId: '',
    glbFileName: '',
    glbFileSize: 0,
    proceduralModelKey: 'camera',
    hasGlassCase: false,
    hasSpotlights: false,
    hasVelvetStanchions: false,
    paintings: DEFAULT_PAINTINGS,
    customFields: [
      { key: 'year_commissioned', label: 'Năm đưa vào sử dụng', value: '1974' },
      { key: 'origin_studio', label: 'Đơn vị sử dụng tại Đài', value: 'Phòng Thời sự — Trường quay S1' },
      { key: 'condition_status', label: 'Tình trạng bảo tồn', value: 'Nguyên bản 95%, còn đủ 3 ống kính tháp xoay' },
    ],
    featured: true,
    orderIndex: 1,
    visibility: 'public',
    ownerUid: 'seed',
  },
  {
    id: 'htv-rca-ribbon-mic-1968',
    title: 'Micro Ribbon Cổ điển RCA 77-DX',
    accessionCode: 'HTV-RD-1968-02',
    category: 'Phát thanh',
    era: 'Thập niên 1960',
    manufacturer: 'RCA Victor Broadcast',
    description:
      'Biểu tượng của phòng thu phát thanh truyền thống với màng ruy-băng nhôm siêu mỏng, vỏ lưới mạ crôm và đai đồng thau khắc chữ. Mang lại chất âm ấm áp, trung thực cho giọng đọc phát thanh viên thời kỳ đầu.',
    thumbnailUrl: '/src/assets/images/exhibit_ribbon_microphone_1795693870829.jpg',
    thumbnailDriveId: '',
    glbUrl: '',
    glbDriveId: '',
    glbFileName: '',
    glbFileSize: 0,
    proceduralModelKey: 'microphone',
    hasGlassCase: false,
    hasSpotlights: false,
    hasVelvetStanchions: false,
    paintings: DEFAULT_PAINTINGS,
    customFields: [
      { key: 'year_commissioned', label: 'Năm đưa vào sử dụng', value: '1968' },
      { key: 'origin_studio', label: 'Đơn vị sử dụng tại Đài', value: 'Phòng Thu Phát thanh A' },
      { key: 'condition_status', label: 'Tình trạng bảo tồn', value: 'Vỏ crôm bóng nguyên vẹn, chân gang đúc' },
    ],
    featured: true,
    orderIndex: 2,
    visibility: 'public',
    ownerUid: 'seed',
  },
  {
    id: 'htv-ampex-reel-recorder-1972',
    title: 'Đầu Ghi Băng Từ Ampex PR-10',
    accessionCode: 'HTV-TP-1972-03',
    category: 'Ghi âm & Băng từ',
    era: 'Thập niên 1970',
    manufacturer: 'Ampex Corporation',
    description:
      'Máy ghi âm băng cối chuyên dụng 2 rãnh dùng cho lưu trữ tư liệu phát thanh và biên tập phóng sự hiện trường. Trang bị hai cuộn băng nhôm cỡ lớn, cụm đầu từ chuẩn phòng thu và cặp đồng hồ VU đèn vàng cổ điển.',
    thumbnailUrl: '/src/assets/images/exhibit_reel_recorder_1795693870979.jpg',
    thumbnailDriveId: '',
    glbUrl: '',
    glbDriveId: '',
    glbFileName: '',
    glbFileSize: 0,
    proceduralModelKey: 'recorder',
    hasGlassCase: false,
    hasSpotlights: false,
    hasVelvetStanchions: false,
    paintings: DEFAULT_PAINTINGS,
    customFields: [
      { key: 'year_commissioned', label: 'Năm đưa vào sử dụng', value: '1972' },
      { key: 'origin_studio', label: 'Đơn vị sử dụng tại Đài', value: 'Trung tâm Lưu trữ Tư liệu Âm thanh' },
      { key: 'condition_status', label: 'Tình trạng bảo tồn', value: 'Hoạt động tốt, đã phục chế dây curoa truyền động' },
    ],
    featured: false,
    orderIndex: 3,
    visibility: 'public',
    ownerUid: 'seed',
  },
];
