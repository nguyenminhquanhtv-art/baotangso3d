const PDFDocument = require('pdfkit');
const fs = require('fs');
const path = require('path');

const OUTPUT_FILE = path.resolve(__dirname, '../public/BaoCao_DeTai_BaoTangSo3D_HTV.pdf');

// Noto Sans fonts have 100% full Vietnamese Unicode diacritics support
const REGULAR_FONT = '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf';
const BOLD_FONT = '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf';
const ITALIC_FONT = '/usr/share/fonts/truetype/noto/NotoSans-Italic.ttf';
const BOLD_ITALIC_FONT = '/usr/share/fonts/truetype/noto/NotoSans-BoldItalic.ttf';

const doc = new PDFDocument({
  size: 'A4',
  margins: { top: 40, bottom: 40, left: 45, right: 45 },
  bufferPages: true,
  autoFirstPage: true,
});

const writeStream = fs.createWriteStream(OUTPUT_FILE);
doc.pipe(writeStream);

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 45;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2; // 505.28 pt

// Elegant Museum Palette
const COLOR_GOLD = '#9E722C';
const COLOR_GOLD_LIGHT = '#C89D54';
const COLOR_DARK = '#1C1510';
const COLOR_MAROON = '#7A1F18';
const COLOR_TEXT = '#2A2420';
const COLOR_MUTED = '#605852';
const COLOR_BG_BOX = '#F8F5F0';
const COLOR_BORDER = '#DECDB7';

// Helper functions with strict coordinate handling
function addPageHeader(doc, num, title) {
  const curY = 46;
  doc.rect(MARGIN, curY, 6, 22).fill(COLOR_MAROON);
  doc.rect(MARGIN + 6, curY, CONTENT_WIDTH - 6, 22).fill(COLOR_BG_BOX);
  doc.strokeColor(COLOR_BORDER).lineWidth(0.8).rect(MARGIN, curY, CONTENT_WIDTH, 22).stroke();

  doc.font(BOLD_FONT).fontSize(11).fillColor(COLOR_MAROON)
    .text(`${num}. ${title.toUpperCase()}`, MARGIN + 14, curY + 5.5, { lineBreak: false });

  doc.x = MARGIN;
  doc.y = curY + 30;
}

function addSubHeader(doc, title) {
  doc.x = MARGIN;
  doc.moveDown(0.2);
  const curY = doc.y;
  // Sleek golden accent block
  doc.rect(MARGIN, curY + 3.5, 4, 8.5).fill(COLOR_GOLD);
  doc.font(BOLD_FONT).fontSize(10).fillColor(COLOR_GOLD)
    .text(title, MARGIN + 10, curY, { width: CONTENT_WIDTH - 10, lineBreak: false });
  doc.x = MARGIN;
  doc.y = curY + 16;
}

function addParagraph(doc, text) {
  doc.x = MARGIN;
  doc.font(REGULAR_FONT).fontSize(9.2).fillColor(COLOR_TEXT)
    .text(text, MARGIN, doc.y, { width: CONTENT_WIDTH, align: 'justify', lineGap: 3 });
  doc.x = MARGIN;
  doc.moveDown(0.2);
}

function addBullet(doc, boldPrefix, text) {
  doc.x = MARGIN;
  const curY = doc.y;
  doc.circle(MARGIN + 8, curY + 5.5, 2.2).fill(COLOR_MAROON);

  const textX = MARGIN + 18;
  const textWidth = CONTENT_WIDTH - 18;

  doc.font(BOLD_FONT).fontSize(9.2).fillColor(COLOR_DARK)
    .text(boldPrefix + ': ', textX, curY, { continued: true, width: textWidth, lineGap: 2.5 });
  doc.font(REGULAR_FONT).fontSize(9.2).fillColor(COLOR_TEXT)
    .text(text, { width: textWidth, lineGap: 2.5 });
  doc.x = MARGIN;
  doc.moveDown(0.18);
}

function addCalloutBox(doc, title, content, boxHeight = 46) {
  doc.x = MARGIN;
  const curY = doc.y + 4;

  doc.roundedRect(MARGIN, curY, CONTENT_WIDTH, boxHeight, 5)
    .fillAndStroke(COLOR_BG_BOX, COLOR_GOLD_LIGHT);

  doc.font(BOLD_FONT).fontSize(8.5).fillColor(COLOR_MAROON)
    .text('GHI CHÚ TRỌNG TÂM:  ' + title.toUpperCase(), MARGIN + 12, curY + 6, { width: CONTENT_WIDTH - 24, lineBreak: false });

  doc.font(REGULAR_FONT).fontSize(8.3).fillColor(COLOR_TEXT)
    .text(content, MARGIN + 12, curY + 20, { width: CONTENT_WIDTH - 24, lineGap: 2.5 });

  doc.x = MARGIN;
  doc.y = curY + boxHeight + 8;
}

function addImageBox(doc, imgRelativePath, caption, targetHeight) {
  const fullPath = path.resolve(__dirname, '..', imgRelativePath);
  if (!fs.existsSync(fullPath)) return;

  doc.x = MARGIN;
  const imgY = doc.y + 2;
  const imgWidth = CONTENT_WIDTH;
  const imgX = MARGIN;

  doc.save();
  doc.roundedRect(imgX, imgY, imgWidth, targetHeight, 4).clip();
  doc.image(fullPath, imgX, imgY, {
    fit: [imgWidth, targetHeight],
    align: 'center',
    valign: 'center',
  });
  doc.restore();

  doc.roundedRect(imgX, imgY, imgWidth, targetHeight, 4).lineWidth(1).strokeColor(COLOR_BORDER).stroke();

  const captionY = imgY + targetHeight + 3;
  doc.font(ITALIC_FONT).fontSize(8).fillColor(COLOR_MUTED)
    .text(`Hình: ${caption}`, MARGIN, captionY, { align: 'center', width: CONTENT_WIDTH, lineBreak: false });

  doc.x = MARGIN;
  doc.y = captionY + 14;
}

function addSideBySideImages(doc, img1Rel, caption1, img2Rel, caption2, targetHeight) {
  const path1 = path.resolve(__dirname, '..', img1Rel);
  const path2 = path.resolve(__dirname, '..', img2Rel);
  if (!fs.existsSync(path1) || !fs.existsSync(path2)) return;

  doc.x = MARGIN;
  const halfWidth = (CONTENT_WIDTH - 14) / 2;
  const curY = doc.y + 2;

  // Box 1
  doc.save();
  doc.roundedRect(MARGIN, curY, halfWidth, targetHeight, 4).clip();
  doc.image(path1, MARGIN, curY, {
    fit: [halfWidth, targetHeight],
    align: 'center',
    valign: 'center',
  });
  doc.restore();
  doc.roundedRect(MARGIN, curY, halfWidth, targetHeight, 4).lineWidth(1).strokeColor(COLOR_BORDER).stroke();

  // Box 2
  doc.save();
  doc.roundedRect(MARGIN + halfWidth + 14, curY, halfWidth, targetHeight, 4).clip();
  doc.image(path2, MARGIN + halfWidth + 14, curY, {
    fit: [halfWidth, targetHeight],
    align: 'center',
    valign: 'center',
  });
  doc.restore();
  doc.roundedRect(MARGIN + halfWidth + 14, curY, halfWidth, targetHeight, 4).lineWidth(1).strokeColor(COLOR_BORDER).stroke();

  const capY = curY + targetHeight + 3;
  doc.font(ITALIC_FONT).fontSize(7.8).fillColor(COLOR_MUTED)
    .text(`Hình A: ${caption1}`, MARGIN, capY, { width: halfWidth, align: 'center', lineBreak: false });
  doc.font(ITALIC_FONT).fontSize(7.8).fillColor(COLOR_MUTED)
    .text(`Hình B: ${caption2}`, MARGIN + halfWidth + 14, capY, { width: halfWidth, align: 'center', lineBreak: false });

  doc.x = MARGIN;
  doc.y = capY + 14;
}

// ============================================================================
// PAGE 1: TRANG BÌA BÁO CÁO (COVER PAGE)
// ============================================================================
function buildPage1() {
  // Decorative top bars
  doc.rect(0, 0, PAGE_WIDTH, 12).fill(COLOR_GOLD);
  doc.rect(0, 12, PAGE_WIDTH, 4).fill(COLOR_MAROON);

  // Agency Header
  doc.font(BOLD_FONT).fontSize(10.5).fillColor(COLOR_MAROON)
    .text('ỦY BAN NHÂN DÂN THÀNH PHỐ HỒ CHÍ MINH', MARGIN, 38, { align: 'center', tracking: 0.5 });
  doc.font(BOLD_FONT).fontSize(11.5).fillColor(COLOR_DARK)
    .text('ĐÀI PHÁT THANH & TRUYỀN HÌNH TP. HỒ CHÍ MINH (HTV)', MARGIN, 53, { align: 'center' });

  // Divider
  doc.strokeColor(COLOR_GOLD_LIGHT).lineWidth(1.2)
    .moveTo(PAGE_WIDTH / 2 - 80, 71)
    .lineTo(PAGE_WIDTH / 2 + 80, 71)
    .stroke();

  // Project Report Title Box
  const titleBoxY = 90;
  doc.roundedRect(MARGIN, titleBoxY, CONTENT_WIDTH, 115, 8)
    .fillAndStroke(COLOR_BG_BOX, COLOR_BORDER);

  doc.font(BOLD_FONT).fontSize(10).fillColor(COLOR_GOLD)
    .text('BÁO CÁO KẾT QUẢ ĐỀ TÀI KHOA HỌC & CÔNG NGHỆ CHUYỂN ĐỔI SỐ', MARGIN + 12, titleBoxY + 14, {
      width: CONTENT_WIDTH - 24,
      align: 'center',
    });

  doc.font(BOLD_FONT).fontSize(18).fillColor(COLOR_MAROON)
    .text('BẢO TÀNG SỐ 3D TƯƠNG TÁC ĐÀI TRUYỀN HÌNH TP. HỒ CHÍ MINH (HTV)', MARGIN + 12, titleBoxY + 33, {
      width: CONTENT_WIDTH - 24,
      align: 'center',
      lineGap: 3,
    });

  doc.font(ITALIC_FONT).fontSize(9.5).fillColor(COLOR_TEXT)
    .text('Không gian thực tế ảo 360° lưu giữ và tôn vinh di sản kỹ thuật phát thanh — truyền hình', MARGIN + 12, titleBoxY + 90, {
      width: CONTENT_WIDTH - 24,
      align: 'center',
    });

  // Hero Cover Image
  const heroImgPath = path.resolve(__dirname, '../public/assets/aistudio/image_491cf5ed.png');
  const heroY = 222;
  const heroH = 225;
  if (fs.existsSync(heroImgPath)) {
    doc.save();
    doc.roundedRect(MARGIN, heroY, CONTENT_WIDTH, heroH, 6).clip();
    doc.image(heroImgPath, MARGIN, heroY, { width: CONTENT_WIDTH, height: heroH });
    doc.restore();
    doc.roundedRect(MARGIN, heroY, CONTENT_WIDTH, heroH, 6).lineWidth(1.5).strokeColor(COLOR_GOLD).stroke();
  }

  // Project Metadata Card
  const metaY = 466;
  const metaH = 175;
  doc.roundedRect(MARGIN, metaY, CONTENT_WIDTH, metaH, 6)
    .fillAndStroke('#FCFAF7', COLOR_BORDER);

  const labelX = MARGIN + 16;
  const valX = MARGIN + 175;
  let curY = metaY + 16;

  const rows = [
    ['Tên đề tài:', 'Bảo tàng Số 3D Di sản Thiết bị Phát thanh & Truyền hình HTV'],
    ['Đơn vị thực hiện:', 'Đài Phát thanh & Truyền hình TP. Hồ Chí Minh (HTV)'],
    ['Chủ nhiệm / Tác giả đề tài:', 'Nguyễn Minh Quân (Ban Kỹ thuật - Quản trị Hệ thống)'],
    ['Địa chỉ Website chính thức:', 'https://baotangso3d-nine.vercel.app/'],
    ['Công nghệ nền tảng:', 'Three.js (WebGL 3D), React, Vite, Firebase, Google Drive API'],
    ['Thời gian hoàn thành:', 'Tháng 12 Năm 2026'],
    ['Mục tiêu báo cáo:', 'Trình Ban Giám đốc & Lãnh đạo Đài nghiệm thu và nhân rộng đề tài'],
  ];

  rows.forEach(([label, val]) => {
    doc.font(BOLD_FONT).fontSize(9).fillColor(COLOR_DARK).text(label, labelX, curY, { lineBreak: false });
    doc.font(REGULAR_FONT).fontSize(9).fillColor(COLOR_TEXT).text(val, valX, curY, { width: CONTENT_WIDTH - 190, lineBreak: false });
    curY += 21;
  });

  // Cover Footer Bar
  doc.rect(0, PAGE_HEIGHT - 32, PAGE_WIDTH, 32).fill(COLOR_DARK);
  doc.font(BOLD_FONT).fontSize(8.5).fillColor('#FFFFFF')
    .text('ĐÀI PHÁT THANH & TRUYỀN HÌNH TP. HỒ CHÍ MINH — CHUYỂN ĐỔI SỐ DI SẢN KỸ THUẬT', 0, PAGE_HEIGHT - 21, {
      align: 'center',
      lineBreak: false,
    });
}

// ============================================================================
// PAGE 2: PHẦN I - TÍNH CẤP THIẾT, MỤC TIÊU & PHẠM VI ĐỀ TÀI
// ============================================================================
function buildPage2() {
  doc.addPage();
  addPageHeader(doc, 'Phần I', 'Tính cấp thiết, Mục tiêu & Phạm vi Đề tài');

  addSubHeader(doc, '1. Bối cảnh lịch sử và Tính cấp thiết của Đề tài');
  addParagraph(doc, 'Đài Phát thanh & Truyền hình Thành phố Hồ Chí Minh (HTV) là một trong những cái nôi phát thanh — truyền hình lớn nhất và lâu đời nhất cả nước, gắn liền với những thời khắc lịch sử hào hùng kể từ ngày phát sóng đầu tiên 01/05/1975. Trải qua hơn nửa thế kỷ xây dựng và trưởng thành, Đài lưu giữ một kho tàng di sản kỹ thuật vô giá: máy quay trường quay Pye Mk V, máy quay cơ 16 ly, máy quay Sony dã ngoại, micro ruy-băng RCA mạ crôm, máy ghi âm băng cối Ampex, bàn trộn âm thanh đèn điện tử, cùng hàng nghìn bức ảnh, tranh tư liệu quý hiếm.');
  addParagraph(doc, 'Tuy nhiên, diện tích trưng bày vật lý có hạn và các hiện vật cơ khí, kim loại cổ kính đứng trước nguy cơ hao mòn, oxy hóa theo thời gian. Đồng thời, công chúng và thế hệ trẻ gặp rào cản khi muốn tiếp cận trực tiếp. Do đó, việc số hóa toàn diện di sản kỹ thuật của Đài thành một Bảo tàng Số 3D tương tác 360 độ trên không gian mạng là nhiệm vụ cấp bách, đáp ứng đúng chiến lược Chuyển đổi Số quốc gia và phát triển văn hóa số của TP. Hồ Chí Minh.');

  addSubHeader(doc, '2. Mục tiêu trọng tâm của Dự án');
  addBullet(doc, 'Bảo tồn số vĩnh cửu di sản kỹ thuật HTV', 'Mỗi hiện vật được quét và số hóa thành mô hình 3D chuẩn GLB độ nét cao, bảo tồn nguyên bản kết cấu cơ khí vĩnh cửu trên đám mây, không lo hư hao.');
  addBullet(doc, 'Tiếp cận không giới hạn không gian — thời gian', 'Công chúng toàn cầu chỉ cần truy cập website độc lập (https://baotangso3d-nine.vercel.app/) trên máy tính hoặc điện thoại thông minh là có thể bước vào bảo tàng ngay tức thì.');
  addBullet(doc, 'Trải nghiệm thị giác và tương tác chân thực', 'Ứng dụng đồ họa không gian 3D WebGL (Three.js), tái hiện trung thực đại sảnh phong cách hoàng gia tân cổ điển, lồng kính bảo tàng, thảm nhung đỏ và ánh sáng đèn chùm sang trọng.');
  addBullet(doc, 'Tự chủ công nghệ & Chi phí vận hành tối ưu', 'Hệ sinh thái kết hợp Vercel Serverless, Google Drive API và Firebase Firestore giúp Đài quản lý nội dung, lưu trữ tài nguyên lớn hoàn toàn miễn phí duy trì hàng tháng.');

  // Visual Banner
  addImageBox(doc, 'src/assets/images/hero_museum_hall_1795693870732.jpg', 'Không gian Trưng bày Di sản Kỹ thuật Phát thanh — Truyền hình HTV', 120);

  addCalloutBox(doc, 'Thông điệp cốt lõi của Đề tài', 'Chuyển đổi số di sản không chỉ là chụp ảnh lưu file, mà là kiến tạo không gian sống động, nơi lịch sử hào hùng HTV trở thành nguồn cảm hứng trực quan cho các thế hệ trẻ.');
}

// ============================================================================
// PAGE 3: PHẦN II - KIẾN TRÚC ĐẠI SẢNH TRUNG TÂM (GRAND LOBBY ROTUNDA)
// ============================================================================
function buildPage3() {
  doc.addPage();
  addPageHeader(doc, 'Phần II', 'Kiến trúc Không gian Bảo tàng Số 3D (Đại sảnh Trung tâm)');

  addParagraph(doc, 'Bảo tàng được thiết kế theo phong cách hoàng gia châu Âu tân cổ điển kết hợp màu sắc nhận diện truyền thống của HTV (vàng đồng, gỗ gụ và đỏ nhung). Cấu trúc bảo tàng bao gồm 4 khu vực không gian chính được kết nối linh hoạt thông qua hệ thống dịch chuyển camera 3D mượt mà.');

  addSubHeader(doc, '1. Đại sảnh Trung tâm (Grand Lobby Rotunda)');
  addParagraph(doc, 'Đại sảnh là trung tâm kết nối toàn bộ bảo tàng với mái vòm trần cao, sàn đá cẩm thạch hoa văn phản chiếu ánh sáng tự nhiên từ đèn chùm pha lê hoàng gia:');

  addBullet(doc, 'Bảng mạ vàng trung tâm', 'Đặt trang trọng giữa đại sảnh, khắc chìm biểu trưng "BẢO TÀNG SỐ HTV — ĐÀI PHÁT THANH VÀ TRUYỀN HÌNH THÀNH PHỐ HỒ CHÍ MINH" bằng chất liệu đồng vàng gương tinh xảo.');
  addBullet(doc, 'Lồng kính trưng bày 3 hiện vật danh dự', 'Bệ đá cẩm thạch trung tâm đặt 3 hiện vật tiêu biểu: Máy Radio cổ, Microphone Ribbon RCA và Đầu máy cối Ampex. Lồng kính trang bị kính quang học chống chói và đèn rọi pin-spot chuyên dụng.');
  addBullet(doc, 'Màn hình Tivi 16:9 phát video liên tục', 'Màn hình LED đặt trang trọng bên phải đại sảnh, liên tục phát các thước phim tư liệu lịch sử phát thanh — truyền hình của Đài, âm thanh phát liên tục đồng hành cùng bước chân du khách.');
  addBullet(doc, 'Bảng LED thống kê tham quan thời gian thực', 'Tự động đếm và hiển thị trực tiếp số lượt khách truy cập, lượt ghé thăm từng phòng triển lãm và số lần mở tương tác xoay 3D.');

  addImageBox(doc, 'public/assets/aistudio/image_491cf5ed.png', 'Toàn cảnh Đại sảnh 3D Bảo tàng Số HTV với Bảng mạ vàng trung tâm và 2 cổng dẫn vào triển lãm', 140);
  addImageBox(doc, 'public/assets/aistudio/image_d112c9aa.png', 'Cận cảnh Lồng kính 3 hiện vật danh dự, Bảng LED thống kê lượt xem và Tivi phát video HTV', 135);
}

// ============================================================================
// PAGE 4: PHÒNG TRIỂN LÃM TRANH TRUYỀN THỐNG & TRIỂN LÃM THIẾT BỊ CỔ
// ============================================================================
function buildPage4() {
  doc.addPage();
  addPageHeader(doc, 'Phần II (tiếp)', 'Các Phòng Triển lãm Tranh & Thiết bị Cổ');

  addSubHeader(doc, '2. Phòng Triển lãm Tranh Truyền thống HTV (Phòng Cánh Trái)');
  addParagraph(doc, 'Bước qua cánh cửa bên trái Đại sảnh, du khách tiến vào hành lang trưng bày các tác phẩm hội họa và ảnh tư liệu vô giá tái hiện từng mốc son lịch sử của Đài:');
  addBullet(doc, 'Trường quay Truyền hình Sài Gòn 1975', 'Tranh sơn dầu khổ lớn ghi lại khoảnh khắc các kỹ sư và biên tập viên thực hiện buổi phát sóng lịch sử đầu tiên sau ngày giải phóng.');
  addBullet(doc, 'Tháp Phát sóng Sài Gòn lúc Hoàng hôn', 'Biểu tượng cánh sóng HTV vươn cao trên bầu trời thành phố, nối nhịp cầu thông tin đến hàng triệu khán thính giả.');
  addBullet(doc, 'Bàn Trộn Âm thanh Đèn Điện tử', 'Hình ảnh phòng thu thanh những năm 1970 với hệ thống đồng hồ VU đo âm lượng bằng đồng thau ấm áp.');
  addBullet(doc, 'Bảng thông tin đồng thau khắc chân tranh', 'Mỗi bức tranh đều có bảng khắc kim loại ghi rõ tên tác phẩm, tác giả, năm sáng tác và ý nghĩa lịch sử sâu sắc.');

  addSubHeader(doc, '3. Phòng Triển lãm Thiết bị Truyền hình Cổ (Phòng Cánh Phải)');
  addParagraph(doc, 'Không gian hành lang dài với hàng cột La Mã cổ kính, trải thảm nhung đỏ và hàng trụ đồng dây nhung trang nghiêm. Dọc hai bên tường là các khung tranh kính tương tác chứa các hiện vật tiêu biểu: Máy quay trường quay Studio Pye Mk V, Máy quay cơ học 16 ly, Máy quay phim dã ngoại Sony...');
  addParagraph(doc, 'Đặc biệt, du khách chỉ cần nhấp chuột hoặc chạm tay vào bất kỳ hiện vật nào trên tường, hệ thống sẽ mở ngay không gian xoay thiết bị 3D 360 độ tương tác.');

  addSideBySideImages(doc,
    'public/assets/aistudio/image_f4075b58.png', 'Hành lang Phòng Triển lãm Thiết bị Truyền hình Cổ',
    'src/assets/images/exhibit_broadcast_camera_1795693871804.jpg', 'Tư liệu Máy quay trường quay Studio Pye Mk V 1974',
    135
  );

  addCalloutBox(doc, 'Trải nghiệm Không gian Mở Linh hoạt', 'Khách tham quan có thể chuyển đổi tức thì giữa Đại sảnh và các Phòng triển lãm chỉ bằng 1 cú nhấp chuột hoặc phím tắt điều hướng mượt mà, không tải lại trang.');
}

// ============================================================================
// PAGE 5: PHÒNG ẢNH LƯU NIỆM & VIDEO MỞ MÀN CINEMATIC 2K
// ============================================================================
function buildPage5() {
  doc.addPage();
  addPageHeader(doc, 'Phần II (tiếp)', 'Phòng Ảnh Lưu niệm & Video Mở màn Cinematic 2K');

  addSubHeader(doc, '4. Phòng Ảnh Khách tham quan & Photobooth Lưu niệm (Phòng Triển lãm số 3)');
  addParagraph(doc, 'Một tính năng tương tác đột phá mang tính gắn kết cộng đồng cao: Du khách có thể kích hoạt webcam thiết bị để chụp ảnh kỷ niệm lồng trong khung hình bảo tàng hoàng gia HTV, viết những lời chúc mừng gửi gắm đến tập thể Đài HTV và bấm "Treo ảnh lên tường". Tấm ảnh kèm lời chúc sẽ được lưu trữ và hiển thị trực tiếp trên tường phòng triển lãm cho tất cả khách tham quan khác cùng chiêm ngưỡng.');

  addImageBox(doc, 'public/assets/aistudio/image_3d09fa94.png', 'Phòng ảnh lưu niệm: Khách tham quan chụp ảnh qua webcam và lưu lại lời chúc tốt đẹp cho Đài HTV', 145);

  addSubHeader(doc, '5. Video Mở màn Điện ảnh (Cinematic 2K) & Hiệu ứng Dissolve Chuyển cảnh');
  addParagraph(doc, 'Ngay khi mở liên kết trang web, một đoạn phim giới thiệu ngắn chất lượng 2K sắc nét tái hiện chiếc máy quay cổ kính xoay trên bệ đá cùng nhạc hiệu mở màn trang trọng sẽ tự động phát toàn màn hình có tiếng. Khi video kết thúc, giao diện áp dụng kỹ thuật Cross-Dissolve hòa tan mờ êm dịu đưa khách bước thẳng vào Đại sảnh 3D mà không hề bị giật khung hình hay chớp đen.');

  addCalloutBox(doc, 'Tính năng Cộng đồng & Cá nhân hóa Độc đáo', 'Việc cho phép khách tham quan để lại ảnh lưu niệm và lời chúc tạo nên cuốn sổ lưu bút kỹ thuật số sống động, gia tăng độ gắn bó giữa công chúng và Đài Truyền hình HTV.');
}

// ============================================================================
// PAGE 6: PHẦN III - TÍNH NĂNG GUIDED TOUR & KHÔNG GIAN XOAY 3D 360 ĐỘ
// ============================================================================
function buildPage6() {
  doc.addPage();
  addPageHeader(doc, 'Phần III', 'Hệ thống Tính năng Tương tác Đột phá');

  addSubHeader(doc, '1. Chế độ Guided Tour (Thuyết minh Dẫn đường Tự động Thông minh)');
  addParagraph(doc, 'Để phục vụ khách tham quan bận rộn hoặc muốn trải nghiệm tự động như một tour du lịch thực tế có hướng dẫn viên, tính năng Guided Tour cung cấp hành trình tham quan tự động hoàn hảo:');
  addBullet(doc, 'Quỹ đạo chuyển động camera 3D mượt mà', 'Camera lướt êm ái qua từng hiện vật theo đường cong spline điện ảnh, không gây chóng mặt hay giật cục.');
  addBullet(doc, 'Thời gian dừng đọc thông minh', 'Hệ thống tự động tính toán thời lượng dừng lại tại mỗi hiện vật theo độ dài văn bản mô tả, đảm bảo người xem có đủ thời gian đọc trọn vẹn thông tin trước khi chuyển sang hiện vật kế tiếp.');
  addBullet(doc, 'Góc quay cận cảnh chuẩn điện ảnh', 'Khi dừng lại trước tranh hoặc thiết bị, camera tự động zoom in cận cảnh lấy trọn cả khung tranh lẫn bảng thông tin chi tiết bằng đồng bên dưới.');

  addSubHeader(doc, '2. Không gian Xoay Thiết bị 3D 360 Độ Tương tác & AR Di động');
  addParagraph(doc, 'Khi chọn xem một hiện vật cụ thể, hệ thống sẽ mở ra một phòng studio 3D chuyên biệt:');
  addBullet(doc, 'Tương tác vật lý 360°', 'Khách có thể xoay tròn mọi góc nhìn, ngắm nhìn từng chi tiết tháp 3 ống kính máy quay, màng ruy-băng micro hoặc cuộn băng Ampex.');
  addBullet(doc, 'Mô phỏng ánh sáng bảo tàng thực tế', 'Du khách có thể chuyển đổi giữa các kiểu đánh đèn: Vàng đèn rọi bảo tàng, Vàng nến ấm sâu, hoặc Trắng trung tính phòng studio.');
  addBullet(doc, 'Tạo mã QR xem thực tế ảo AR', 'Tự động tạo mã QR Code để khách quét bằng điện thoại và trải nghiệm mô hình hiện vật ngay trong không gian thực.');

  addImageBox(doc, 'public/assets/aistudio/image_d167d607.png', 'Giao diện Xoay thiết bị 3D 360°: Hiện vật Máy quay 16 ly với đầy đủ nút điều khiển và mã QR di động', 155);
}

// ============================================================================
// PAGE 7: PHẦN IV - CỔNG QUẢN TRỊ ADMIN PORTAL & KẾT NỐI ĐÁM MÂY
// ============================================================================
function buildPage7() {
  doc.addPage();
  addPageHeader(doc, 'Phần IV', 'Hệ thống Quản trị Trung tâm (Admin Portal) & Bảo mật');

  addParagraph(doc, 'Toàn bộ nội dung, hình ảnh, mô hình 3D và cấu hình của bảo tàng được điều khiển thông qua Cổng Quản trị (Admin Portal) bảo mật cấp cao, giúp Ban Quản trị cập nhật nội dung dễ dàng mà không cần can thiệp vào mã nguồn lập trình.');

  addSubHeader(doc, '1. Cơ chế Xác thực & Bảo mật Phân quyền Hai Lớp');
  addBullet(doc, 'Lớp 1 — Mật khẩu mã hóa chuẩn ngân hàng', 'Bảo vệ bằng thuật toán mã hóa mật khẩu PBKDF2/scrypt có muối chống tấn công dò mật khẩu.');
  addBullet(doc, 'Lớp 2 — Xác thực Google OAuth Chủ sở hữu', 'Chỉ tài khoản Google chính thức của người phụ trách (nguyenminhquanhtv@gmail.com) mới có quyền ghi dữ liệu lên đám mây và kết nối Google Drive.');
  addBullet(doc, 'Chế độ Bảo trì (Maintenance Mode)', 'Khi cần nâng cấp hoặc bổ sung hiện vật mới, Ban quản trị kích hoạt Chế độ Bảo trì chỉ bằng một nút bấm; du khách truy cập sẽ thấy thông báo bảo trì trang nhã.');

  addSubHeader(doc, '2. Tích hợp Lưu trữ Đám mây Google Drive API Miễn phí');
  addParagraph(doc, 'Khắc phục triệt để nhược điểm tốn kém chi phí lưu trữ server đối với các file 3D nặng, hệ thống kết nối trực tiếp với Google Drive. Ban quản trị có thể tải lên các file mô hình .glb, video MP4, nhạc nền MP3 và hình ảnh mà không lo giới hạn dung lượng lưu trữ của máy chủ.');

  addSubHeader(doc, '3. Bảng Điều khiển Ánh sáng 3D & Lồng kính Đại sảnh');
  addParagraph(doc, 'Hệ thống cho phép Ban quản trị tinh chỉnh trực tiếp độ phơi sáng, cường độ đèn rọi chính, độ phản chiếu vỏ máy kim loại, độ trong suốt lồng kính và lựa chọn 3 hiện vật danh dự trưng bày tại Đại sảnh.');

  // 4 Admin Screenshots in 2x2 Grid
  addSideBySideImages(doc,
    'public/assets/aistudio/image_3edf5df5.png', 'Bảng tinh chỉnh Ánh sáng 3D & Lồng kính',
    'public/assets/aistudio/image_f2d0255d.png', 'Giao diện chọn 3 hiện vật Lồng kính Đại sảnh',
    110
  );

  addSideBySideImages(doc,
    'public/assets/aistudio/image_eaa943d7.png', 'Bảng điều khiển Chế độ Bảo trì và Mật khẩu',
    'public/assets/aistudio/image_be23635e.png', 'Giao diện chỉnh sửa thông tin hiện vật',
    110
  );
}

// ============================================================================
// PAGE 8: PHẦN V - SO SÁNH HIỆU QUẢ, TỐI ƯU KỸ THUẬT & KẾT LUẬN
// ============================================================================
function buildPage8() {
  doc.addPage();
  addPageHeader(doc, 'Phần V', 'Đánh giá Hiệu quả, Tối ưu Kỹ thuật & Kết luận');

  addSubHeader(doc, '1. So sánh Hiệu quả giữa Bảo tàng Vật lý và Bảo tàng Số 3D HTV');

  // Table
  const tableY = doc.y + 2;
  const colW = [95, 205, 205];
  const rowH = 22;

  // Header
  doc.rect(MARGIN, tableY, CONTENT_WIDTH, rowH).fill(COLOR_MAROON);
  doc.font(BOLD_FONT).fontSize(8.5).fillColor('#FFFFFF')
    .text('Tiêu chí so sánh', MARGIN + 8, tableY + 6.5, { width: colW[0] - 16, lineBreak: false })
    .text('Bảo tàng Truyền thống (Vật lý)', MARGIN + colW[0] + 8, tableY + 6.5, { width: colW[1] - 16, lineBreak: false })
    .text('Bảo tàng Số 3D HTV (Đề tài)', MARGIN + colW[0] + colW[1] + 8, tableY + 6.5, { width: colW[2] - 16, lineBreak: false });

  const tableData = [
    ['Chi phí đầu tư', 'Hàng tỷ đồng xây dựng & bảo trì vật lý', 'Tối ưu, tận dụng hạ tầng đám mây 0 đồng'],
    ['Phạm vi tiếp cận', 'Bó hẹp tại chỗ, cần khách đến trực tiếp', 'Toàn cầu, phục vụ hàng triệu người 24/7'],
    ['Bảo quản hiện vật', 'Hao mòn, rỉ sét cơ khí theo năm tháng', 'Lưu giữ số hóa 3D nguyên bản vĩnh cửu'],
    ['Khả năng mở rộng', 'Khó cơi nới diện tích trưng bày vật lý', 'Không giới hạn, thêm hiện vật số dễ dàng'],
    ['Tính tương tác', 'Chỉ nhìn qua kính, không được chạm vào', 'Xoay 360°, zoom cận cảnh, chụp ảnh AI'],
  ];

  let rowY = tableY + rowH;
  tableData.forEach(([c1, c2, c3], idx) => {
    const bg = idx % 2 === 0 ? '#FFFFFF' : COLOR_BG_BOX;
    doc.rect(MARGIN, rowY, CONTENT_WIDTH, rowH).fillAndStroke(bg, COLOR_BORDER);
    doc.font(BOLD_FONT).fontSize(8.2).fillColor(COLOR_DARK)
      .text(c1, MARGIN + 8, rowY + 6.5, { width: colW[0] - 16, lineBreak: false });
    doc.font(REGULAR_FONT).fontSize(8.2).fillColor(COLOR_TEXT)
      .text(c2, MARGIN + colW[0] + 8, rowY + 6.5, { width: colW[1] - 16, lineBreak: false });
    doc.font(BOLD_FONT).fontSize(8.2).fillColor(COLOR_MAROON)
      .text(c3, MARGIN + colW[0] + colW[1] + 8, rowY + 6.5, { width: colW[2] - 16, lineBreak: false });
    rowY += rowH;
  });

  doc.x = MARGIN;
  doc.y = rowY + 8;

  addSubHeader(doc, '2. Giải pháp Kỹ thuật Đảm bảo Hiệu năng Siêu nhẹ & Chống Lag');
  addBullet(doc, 'Nén mô hình GLB & Texture Draco', 'Các mô hình 3D được tối ưu hóa lưới đa giác và nén dung lượng, giúp tải trang nhanh chóng chỉ trong 1-2 giây.');
  addBullet(doc, 'Cơ chế Pre-warming thông minh', 'Khi video mở màn chuẩn bị kết thúc, hệ thống âm thầm nạp nền cảnh 3D ở hậu trường để chuyển cảnh mượt mà không khựng hình.');
  addBullet(doc, 'Phát trực tuyến phân đoạn (HTTP 206)', 'Video tivi và video mở màn hỗ trợ stream từng phần, tiết kiệm 80% băng thông mạng cho người xem trên 4G/5G.');

  addSubHeader(doc, '3. Kết luận & Đề xuất Kiến nghị');
  addParagraph(doc, 'Đề tài "Xây dựng Không gian Bảo tàng Số 3D Tương tác Đài Truyền hình TP. Hồ Chí Minh" đã hoàn thành xuất sắc tất cả các mục tiêu đề ra: xây dựng thành công không gian triển lãm 3D lộng lẫy, tích hợp trọn vẹn hiện vật lịch sử quý báu, vận hành ổn định trên nền tảng đám mây và sẵn sàng phục vụ công chúng.');

  addCalloutBox(
    doc,
    'Đề xuất kiến nghị với Lãnh đạo Đài HTV',
    'Kính đề nghị Ban Giám đốc Đài nghiệm thu đề tài và cho phép tích hợp liên kết Bảo tàng Số lên Cổng thông tin điện tử chính thức HTV để lan tỏa sâu rộng di sản kỹ thuật đến khán thính giả cả nước.',
    46
  );

  // Signature Block
  const sigY = doc.y + 12;
  const sigColW = CONTENT_WIDTH / 2;

  doc.font(BOLD_FONT).fontSize(9.5).fillColor(COLOR_DARK)
    .text('XÁC NHẬN CỦA BAN LÃNH ĐẠO ĐÀI', MARGIN, sigY, { width: sigColW, align: 'center', lineBreak: false });
  doc.font(ITALIC_FONT).fontSize(8).fillColor(COLOR_MUTED)
    .text('(Ký, ghi rõ họ tên và đóng dấu)', MARGIN, sigY + 14, { width: sigColW, align: 'center', lineBreak: false });

  doc.font(BOLD_FONT).fontSize(9.5).fillColor(COLOR_DARK)
    .text('NGƯỜI LẬP BÁO CÁO / CHỦ NHIỆM ĐỀ TÀI', MARGIN + sigColW, sigY, { width: sigColW, align: 'center', lineBreak: false });
  doc.font(ITALIC_FONT).fontSize(8).fillColor(COLOR_MUTED)
    .text('(Ký và ghi rõ họ tên)', MARGIN + sigColW, sigY + 14, { width: sigColW, align: 'center', lineBreak: false });

  doc.font(BOLD_FONT).fontSize(10.5).fillColor(COLOR_MAROON)
    .text('Nguyễn Minh Quân', MARGIN + sigColW, sigY + 65, { width: sigColW, align: 'center', lineBreak: false });
}

// ============================================================================
// STAMP HEADERS & FOOTERS (PAGES 2+)
// ============================================================================
function stampHeadersAndFooters(doc) {
  const range = doc.bufferedPageRange();
  for (let i = 1; i < range.count; i++) {
    doc.switchToPage(i);

    const oldBm = doc.page.margins.bottom;
    const oldTm = doc.page.margins.top;
    doc.page.margins.bottom = 0;
    doc.page.margins.top = 0;

    // Running Header
    doc.rect(MARGIN, 24, CONTENT_WIDTH, 1.2).fill(COLOR_GOLD_LIGHT);
    doc.font(BOLD_FONT).fontSize(7.5).fillColor(COLOR_MAROON)
      .text('ĐÀI PHÁT THANH & TRUYỀN HÌNH TP. HỒ CHÍ MINH (HTV)', MARGIN, 14, { lineBreak: false });
    doc.font(REGULAR_FONT).fontSize(7.5).fillColor(COLOR_MUTED)
      .text('BÁO CÁO ĐỀ TÀI: BẢO TÀNG SỐ 3D TƯƠNG TÁC', MARGIN, 14, { align: 'right', width: CONTENT_WIDTH, lineBreak: false });

    // Running Footer
    doc.rect(MARGIN, PAGE_HEIGHT - 34, CONTENT_WIDTH, 0.8).fill(COLOR_BORDER);
    doc.font(REGULAR_FONT).fontSize(7.5).fillColor(COLOR_MUTED)
      .text('Website dự án: https://baotangso3d-nine.vercel.app/', MARGIN, PAGE_HEIGHT - 24, { lineBreak: false });
    doc.font(BOLD_FONT).fontSize(8).fillColor(COLOR_DARK)
      .text(`Trang ${i + 1} / ${range.count}`, MARGIN, PAGE_HEIGHT - 24, { align: 'right', width: CONTENT_WIDTH, lineBreak: false });

    doc.page.margins.bottom = oldBm;
    doc.page.margins.top = oldTm;
  }
}

// EXECUTE BUILD
buildPage1();
buildPage2();
buildPage3();
buildPage4();
buildPage5();
buildPage6();
buildPage7();
buildPage8();

// Stamping
stampHeadersAndFooters(doc);

doc.end();

writeStream.on('finish', () => {
  const stats = fs.statSync(OUTPUT_FILE);
  console.log('PDF generation complete!');
  console.log('File saved to:', OUTPUT_FILE);
  console.log('Total file size:', (stats.size / 1024 / 1024).toFixed(2), 'MB');
});
