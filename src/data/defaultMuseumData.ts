import { GalleryPainting, MuseumExhibit, MuseumSettings } from '../types/museum';

export const HERO_MUSEUM_IMAGE = '/src/assets/images/hero_museum_hall_1795693870732.jpg';

export const DEFAULT_PAINTINGS: GalleryPainting[] = [
  {
    title: 'Trường quay Truyền hình Sài Gòn 1975',
    caption: 'Tư liệu tranh sơn dầu mô tả không khí ghi hình trực tiếp tại trường quay truyền hình đầu tiên tại TP. Hồ Chí Minh.',
    imageUrl: '/src/assets/images/painting_studio_saigon_1795693869775.jpg',
    driveFileId: '',
  },
  {
    title: 'Tháp Phát sóng Sài Gòn lúc Hoàng hôn',
    caption: 'Biểu tượng truyền dẫn sóng phát thanh và truyền hình vươn cao trên bầu trời Thành phố Hồ Chí Minh.',
    imageUrl: '/src/assets/images/painting_transmission_tower_1795693870224.jpg',
    driveFileId: '',
  },
  {
    title: 'Bàn Trộn Âm thanh Đèn Điện tử',
    caption: 'Phòng điều khiển âm thanh phát thanh với các đèn điện tử phát sáng ấm áp và đồng hồ VU đồng thau.',
    imageUrl: '/src/assets/images/painting_broadcast_console_1795693869707.jpg',
    driveFileId: '',
  },
  {
    title: 'Đại sảnh Trưng bày Di sản HTV',
    caption: 'Không gian lưu giữ những chứng nhân lịch sử của ngành phát thanh và truyền hình miền Nam.',
    imageUrl: HERO_MUSEUM_IMAGE,
    driveFileId: '',
  },
];

export const DEFAULT_MUSEUM_SETTINGS: MuseumSettings = {
  siteTitle: 'Bảo tàng Thiết bị Cổ HTV',
  siteSubtitle: 'Đài Phát thanh & Truyền hình Thành phố Hồ Chí Minh',
  logoUrl: '',
  logoDriveId: '',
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
  bgMusicUrl: '',
  bgMusicTitle: 'Giai điệu Phát thanh Cổ điển (Nhạc nền Bảo tàng)',
  bgMusicDriveId: '',
  driveFolderId: '',
  customFieldDefs: [
    { key: 'year_commissioned', label: 'Năm đưa vào sử dụng' },
    { key: 'origin_studio', label: 'Đơn vị sử dụng tại Đài' },
    { key: 'condition_status', label: 'Tình trạng bảo tồn' },
  ],
  defaultPaintings: DEFAULT_PAINTINGS,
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
