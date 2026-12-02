# Hướng dẫn triển khai chatbot OmniRoute cho QLTHVN

**Phương án triển khai:** GitHub của Tùng → Vercel → `qlthvn.com` cho website. Backend Vercel → Cloudflare Access và Tunnel → OmniRoute trên điện thoại Android → nhà cung cấp AI cho chatbot. Điện thoại thay cho máy chạy gateway. Laptop có thể tắt và không cần thuê VPS. Khi điện thoại mất mạng hoặc tiến trình trên Android dừng, website vẫn phục vụ các chức năng độc lập với chatbot.

**Mã nguồn đối chiếu ngày 02/12/2026:** nhánh `main` của `tungzuizer/school-management`, commit `c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e`. Đây là commit trên GitHub. Cần kiểm riêng commit trong bản Production của Vercel trước khi triển khai. Các lệnh và phép thử trong tài liệu là hướng dẫn thực hiện. Tại thời điểm soạn, chưa chạy chúng với điện thoại, tunnel, key hay Production của dự án. [Commit đối chiếu](https://github.com/tungzuizer/school-management/commit/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e)

## Mục lục

- [1. Kiến trúc và đường đi của câu hỏi](#1-kiến-trúc-và-đường-đi-của-câu-hỏi)
- [2. Repo hiện đã có gì](#2-repo-hiện-đã-có-gì)
- [3. Chuẩn bị OmniRoute trên điện thoại](#3-chuẩn-bị-omniroute-trên-điện-thoại)
- [4. Tạo Cloudflare Tunnel và Cloudflare Access](#4-tạo-cloudflare-tunnel-và-cloudflare-access)
- [5. Thử API từ điện thoại và từ Internet](#5-thử-api-từ-điện-thoại-và-từ-internet)
- [6. Các thay đổi cần thực hiện trên repo](#6-các-thay-đổi-cần-thực-hiện-trên-repo)
- [7. Triển khai Vercel Preview](#7-triển-khai-vercel-preview)
- [8. Đưa lên qlthvn.com](#8-đưa-lên-qlthvncom)
- [9. Vận hành và xử lý lỗi](#9-vận-hành-và-xử-lý-lỗi)
- [10. Biên bản nghiệm thu](#10-biên-bản-nghiệm-thu)

## 1. Kiến trúc và đường đi của câu hỏi

```text
Khi triển khai
GitHub của Tùng → Vercel build Next.js → qlthvn.com

Khi người dùng hỏi chatbot
Trình duyệt → Next.js Server Action trên Vercel
            → Cloudflare Access kiểm quyền của backend
            → Cloudflare Tunnel chuyển yêu cầu đến cloudflared trên Android
            → OmniRoute nhận yêu cầu trên 127.0.0.1:20128
            → Nhà cung cấp AI chạy model

Khi model trả lời
Model → OmniRoute → Cloudflare → Server Action → khung chat
```

| Thành phần | Trách nhiệm |
| --- | --- |
| GitHub | Quản lý code và phiên bản. Bản Preview và Production cần truy được về commit. |
| Vercel và Next.js | Chạy website, xác thực người dùng, kiểm quyền, chuẩn bị dữ liệu được phép gửi và gọi gateway từ server. |
| PostgreSQL và Prisma | Phục vụ nghiệp vụ hiện tại của website. Bản chatbot hướng dẫn sử dụng không cần đọc hồ sơ học sinh hoặc chạy migration riêng. |
| Cloudflare Tunnel | Tạo đường HTTPS ổn định về điện thoại. `cloudflared` chủ động kết nối tới Cloudflare. |
| Cloudflare Access | Quyết định backend nào được phép dùng hostname của gateway. Người dùng website vẫn đăng nhập ở QLTHVN. |
| OmniRoute | **AI gateway.** Nhận yêu cầu tương thích OpenAI, xác thực key OmniRoute, tìm model hoặc combo, gọi nhà cung cấp và chuẩn hóa phản hồi. |
| Nhà cung cấp AI | Vận hành model. API key hoặc phương thức xác thực của nhà cung cấp được thiết lập bên trong OmniRoute nếu nhà cung cấp yêu cầu. Quota và phí phụ thuộc nhà cung cấp. |
| Model hoặc combo | Model sinh văn bản. Combo là cấu hình định tuyến của OmniRoute, có thể chọn giữa nhiều model. OmniRoute có thể dùng kết quả cache hoặc model khác theo cấu hình nên log gateway giúp xác định lượt gọi thực tế. |

**Ví dụ:** giáo viên hỏi “Làm sao xem lịch dạy?”. Backend kiểm phiên, lấy đoạn hướng dẫn sử dụng được phép chia sẻ và gửi cùng câu hỏi. Model soạn câu trả lời. Backend đọc `choices[0].message.content` và trả văn bản về giao diện. Luồng này dùng cùng yêu cầu HTTP và không có callback riêng. Website chỉ cần key OmniRoute cùng credential Access. Key Google chỉ liên quan nếu upstream bạn tự chọn yêu cầu xác thực với Google. [Định dạng OpenAI-compatible của OmniRoute](https://github.com/cheaper-inference/OmniRoute/wiki/Openai-Compatibility) · [Cloudflare Tunnel routing](https://developers.cloudflare.com/tunnel/concepts/routing/)

## 2. Repo hiện đã có gì

| Phần đã đọc tại commit đối chiếu | Hành vi trong mã nguồn |
| --- | --- |
| Khung chat nổi | `FloatingAIChatWidget` gọi `askGeneralAI(query, userRole)`. Layout giáo viên và học sinh có nhúng widget. Đây là mốc để chọn đúng màn hình khi kiểm Preview, còn bản Production cần xác minh theo deployment. [Widget](https://github.com/tungzuizer/school-management/blob/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e/src/components/ui/FloatingAIChatWidget.tsx#L68) · [Giáo viên](https://github.com/tungzuizer/school-management/blob/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e/src/app/teacher/layout.tsx#L463) · [Học sinh](https://github.com/tungzuizer/school-management/blob/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e/src/app/student/layout.tsx#L421) |
| Server Action của khung chat | `askGeneralAI` kiểm câu hỏi rỗng, lấy `userRole` do client truyền, gọi `getComprehensiveAIContext(query)` và ghép kết quả vào prompt. Action này chưa kiểm phiên ngay trong hàm. Hàm truy vấn không nhận scope người gọi, và nhiều truy vấn không có điều kiện trường hay điểm trường. [Action](https://github.com/tungzuizer/school-management/blob/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e/src/lib/ai-actions.ts#L6) · [Truy vấn dữ liệu](https://github.com/tungzuizer/school-management/blob/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e/src/lib/ai-data-engine.ts#L8) |
| Provider | `getAISettings` ưu tiên từng trường trong `SystemSetting`, rồi biến `OMNIROUTE_*`, rồi các biến `OPENAI_*` tương ứng và giá trị mặc định. Có URL ngrok cố định trong code và nhánh đổi địa chỉ loopback sang URL đó khi chạy Production hoặc Vercel. Chỉ đặt key mà bỏ URL có thể khiến backend gọi nhầm gateway. [Thứ tự cấu hình](https://github.com/tungzuizer/school-management/blob/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e/src/lib/ai-provider.ts#L26) |
| Lời gọi HTTP | `aiChatCompletion` nối `/chat/completions`, gửi Bearer key, `stream: false` và đọc JSON. Timer **4 giây** bị hủy ngay khi `fetch` trả `Response`, trước khi `response.json()` kết thúc. Nhánh hiện tại chưa gửi hai header Cloudflare Access. [Xử lý HTTP](https://github.com/tungzuizer/school-management/blob/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e/src/lib/ai-provider.ts#L94) · [Timer và nội dung phản hồi](https://github.com/tungzuizer/school-management/blob/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e/src/lib/ai-provider.ts#L145) |
| Phản hồi dự phòng | Nếu lời gọi OmniRoute không trả văn bản hợp lệ, mã có thể gọi Gemini nếu có biến tương ứng, rồi dùng `generateLocalSmartAIResponse` và vẫn trả `success: true`. Khi chạy Vitest, provider có nhánh trả phản hồi cục bộ ngay từ đầu. [Chế độ test](https://github.com/tungzuizer/school-management/blob/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e/src/lib/ai-provider.ts#L82) · [Fallback](https://github.com/tungzuizer/school-management/blob/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e/src/lib/ai-provider.ts#L185) |
| Quản trị cấu hình | `getAISettingsConfig` trả nguyên `apiKey` cho client. Action đọc/lưu kiểm phiên nhưng chưa kiểm vai trò ngay trong hàm. `testAIConnection` gọi provider chung và có thể báo thành công bằng phản hồi dự phòng. Giao diện nạp key trả về vào state, nên cần sửa đồng bộ sau khi bỏ field phía server. [Actions](https://github.com/tungzuizer/school-management/blob/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e/src/app/admin/ai-config/actions.ts) · [Giao diện cấu hình](https://github.com/tungzuizer/school-management/blob/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e/src/app/admin/ai-config/page.tsx#L32) |
| Build và chạy | `package.json` dùng Next.js 16, NextAuth 4, Prisma 6 và Vitest. `npm run build` và `vercel-build` gọi `prisma generate` rồi build Next.js. `vercel.json` ở commit này cấu hình header và chưa khai báo thời gian chạy Function. [Package](https://github.com/tungzuizer/school-management/blob/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e/package.json#L5) · [vercel.json](https://github.com/tungzuizer/school-management/blob/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e/vercel.json) |

**Hệ quả khi triển khai:** thực hiện mục 6 trước khi nhập key thật vào Vercel. Dùng chatbot bản đầu để hỏi đáp hướng dẫn sử dụng từ tài liệu công khai. Việc bổ sung hỏi đáp KPI hoặc hồ sơ phải đi qua backend có kiểm quyền và truy vấn đúng phạm vi. Mã xử lý văn bản nhận dạng cá nhân trong provider không thay cho điều kiện lọc ở database.

## 3. Chuẩn bị OmniRoute trên điện thoại

### 3.1. Cài đặt và chạy

Nếu điện thoại đã mở được dashboard OmniRoute, tiếp tục từ mục 3.2. Nếu chưa, cài Termux từ bản phân phối được dự án hướng dẫn, rồi mở Termux và chạy:

```bash
pkg update
pkg install nodejs python build-essential git curl
node --version
npm --version
npm view omniroute version engines
npm install -g omniroute
omniroute
```

Kiểm tra Node khớp `engines` của bản OmniRoute đang cài. Mở trình duyệt Android tại `http://127.0.0.1:20128`. Nếu OmniRoute báo cổng khác, dùng cổng và địa chỉ thực tế trong các bước còn lại. Giữ dashboard có mật khẩu quản trị. Ghi lại phiên bản gói hoạt động bằng `npm list -g omniroute --depth=0` và lưu vào biên bản. Giữ nguyên phiên bản đã nghiệm thu khi triển khai. [Hướng dẫn Termux của OmniRoute](https://github.com/cheaper-inference/OmniRoute/blob/release/v3.8.55/docs/guides/TERMUX_GUIDE.md)

Nếu API ngay trên điện thoại lỗi `500` và log nhắc tới native module như `sharp`, trước hết xác định phiên bản OmniRoute, Node, Android và kiến trúc CPU. Đối chiếu issue của upstream và kiểm lại bằng bản sửa thích hợp trên thiết bị. Dừng ở bước thử nội bộ cho tới khi có JSON hợp lệ. Upstream có báo cáo lỗi cho một tổ hợp Android ARM64 cụ thể. [Issue tương thích Termux](https://github.com/cheaper-inference/OmniRoute/issues/21731)

### 3.2. Nối một model và chuẩn bị key website

1. Trong dashboard OmniRoute, mở **Providers** và kết nối một nhà cung cấp bạn có quyền dùng. Hoàn tất phương thức xác thực mà nhà cung cấp yêu cầu.
2. Chọn một **model cụ thể**, thử câu `Hãy chào bằng một câu tiếng Việt` và chép **model ID đầy đủ** mà OmniRoute hiển thị. Chỉ đổi sang combo sau khi thử được model đơn. Combo có thể chuyển model khi lỗi hoặc hết quota, tùy quy tắc đã đặt.
3. Trong **API Keys** hoặc **Endpoints**, tùy phiên bản, tạo một key dành cho Preview. Nếu key từng bị chia sẻ đầy đủ, thu hồi key cũ trước khi dùng key mới.
4. Bật `REQUIRE_API_KEY` cho các API sinh nội dung theo tài liệu phiên bản đang chạy. Kiểm quyền thực tế bằng `POST /v1/chat/completions` với key đúng và key sai. Kết quả từ `GET /v1/models` có thể được bảo vệ bằng điều kiện khác, nên phép thử đó chỉ hữu ích khi xem danh sách model. [Cấu hình provider và key](https://github.com/cheaper-inference/OmniRoute/wiki/setup-guide) · [Xác thực API suy luận](https://github.com/cheaper-inference/OmniRoute/wiki/Inference-Auth-Posture)

## 4. Tạo Cloudflare Tunnel và Cloudflare Access

### 4.1. Chuẩn bị hostname và xác định quyền DNS

Chọn hostname riêng, ví dụ `omni.example.com`, thuộc một tên miền đã được cấu hình trong Cloudflare. `example.com` là giá trị minh họa. Nếu chỉ có `qlthvn.com` và DNS vẫn dùng Tenten như lịch sử dự án, kiểm tra lại nameserver và quyền quản trị. Ưu tiên tên miền khác đã có trên Cloudflare để giữ tuyến hiện tại của `qlthvn.com`. Nếu phải chuyển vùng DNS `qlthvn.com`, người quản trị cần đối chiếu bản ghi Vercel, email và các dịch vụ khác trước khi đổi nameserver. Tài liệu này không yêu cầu đổi nơi chạy website. [Điều kiện Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/get-started/) · [Cloudflare Tunnel và cấu hình DNS](https://developers.cloudflare.com/cloudflare-one/faq/cloudflare-tunnels-faq/)

### 4.2. Tạo tunnel và chạy connector

1. **Cloudflare Dashboard → Networking → Tunnels → Create Tunnel**. Đặt tên `qlthvn-omniroute` và lấy **tunnel token** dùng để kết nối connector.
2. Mở một phiên Termux riêng để giữ OmniRoute đang chạy. Chạy đoạn dưới trong Bash và dán token tại lời nhắc. Nếu đã có file token đúng, bỏ qua đoạn tạo file và chỉ chạy `cloudflared tunnel run`. Nếu cần đổi token, xác nhận đúng tunnel và quản lý việc thu hồi token cũ trong dashboard.

```bash
pkg install cloudflared
cloudflared --version

mkdir -p "$HOME/.cloudflared"
chmod 700 "$HOME/.cloudflared"
umask 077

read -r -s -p 'Tunnel token: ' TUNNEL_SETUP_TOKEN
printf '\n'
if [ -n "$TUNNEL_SETUP_TOKEN" ] && [ ! -e "$HOME/.cloudflared/qlthvn-tunnel.token" ]; then
  printf '%s\n' "$TUNNEL_SETUP_TOKEN" > "$HOME/.cloudflared/qlthvn-tunnel.token"
fi
unset TUNNEL_SETUP_TOKEN

cloudflared tunnel run --token-file "$HOME/.cloudflared/qlthvn-tunnel.token"
```

3. Xem Cloudflare báo **Healthy** cho connector. Nếu chưa kết nối, kiểm mạng điện thoại, token và log connector. Healthy xác nhận kết nối giữa thiết bị và Cloudflare. Mục 5 sẽ xác nhận đường đi tiếp tới API OmniRoute. [Gói Termux cloudflared](https://github.com/termux/termux-packages/tree/master/packages/cloudflared) · [Tham số token-file](https://developers.cloudflare.com/tunnel/reference/run-parameters/#token-file)

### 4.3. Khóa hostname rồi công bố tuyến

1. Trong **Zero Trust → Access controls → Service credentials → Service Tokens**, chọn **Create Service Token**. Đặt tên `qlthvn-vercel-preview`. Lưu **Client ID**, **Client Secret** và ngày hết hạn. Secret được hiển thị lúc tạo.
2. Trong **Access → Applications**, tạo ứng dụng **Self-hosted** cho toàn bộ hostname `omni.example.com`. Tạo policy **Service Auth** và cho phép đúng Service Token vừa tạo.
3. Trong tunnel `qlthvn-omniroute`, thêm **Published application route**. Đặt hostname `omni.example.com` và service kiểu HTTP trỏ về `127.0.0.1:20128`. Giữ cả tên miền gateway dưới chính sách Access vì tuyến này cũng có thể chuyển tiếp các đường dẫn dashboard.
4. Ghi Base URL của website là `https://omni.example.com/v1`. Địa chỉ nội bộ ở điện thoại là `http://127.0.0.1:20128`. Backend thêm `/chat/completions` vào Base URL khi gửi câu hỏi. [Hướng dẫn tạo tuyến](https://developers.cloudflare.com/tunnel/get-started/) · [Service Auth và header](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/)

| Credential | Nơi lưu | Nơi sử dụng |
| --- | --- | --- |
| Tunnel token | File riêng của Termux | `cloudflared` đăng ký kết nối với Cloudflare. |
| Access Client ID và Client Secret | Biến môi trường backend Vercel | Header `CF-Access-Client-Id` và `CF-Access-Client-Secret`. |
| OmniRoute API key | Biến môi trường backend Vercel | Header `Authorization: Bearer …` khi gọi OmniRoute. |
| Credential của nhà cung cấp model | Cấu hình provider trong OmniRoute | OmniRoute xác thực khi gọi upstream. |

## 5. Thử API từ điện thoại và từ Internet

### 5.1. Chuẩn bị cùng một câu mẫu

Trong Termux hoặc Git Bash, thay model minh họa bằng ID thật. Biến `PAYLOAD` chỉ chứa câu hỏi thử. Giá trị `max_tokens` giới hạn số token đầu ra của lần thử.

```bash
PAYLOAD='{
  "model": "THAY_BANG_MODEL_ID",
  "messages": [
    {"role": "user", "content": "Hãy chào bằng một câu tiếng Việt."}
  ],
  "max_tokens": 120,
  "stream": false
}'
```

### 5.2. Gọi API nội bộ trên điện thoại

Mở một phiên Termux khác, tạo `PAYLOAD` như trên, rồi nhập key tại lời nhắc.

```bash
read -r -s -p 'OmniRoute API key: ' OMNI_TEST_KEY
printf '\n'
curl --silent --show-error --max-time 45 \
  --write-out '\nHTTP %{http_code} | %{time_total}s\n' \
  'http://127.0.0.1:20128/v1/chat/completions' \
  --header "Authorization: Bearer $OMNI_TEST_KEY" \
  --header 'Content-Type: application/json' \
  --data-binary "$PAYLOAD"
unset OMNI_TEST_KEY
```

**Đạt khi:** HTTP `200` và JSON có `choices[0].message.content`. Sau đó gọi lại với key sai để xác nhận route sinh nội dung từ chối. Nếu bước này lỗi, kiểm OmniRoute, cổng, model hoặc upstream trước khi kiểm Cloudflare. [API chat OmniRoute](https://github.com/cheaper-inference/OmniRoute/wiki/API-Reference)

### 5.3. Gọi API HTTPS từ một máy khác

Chạy trên thiết bị khác có Bash và curl. Đặt lại `PAYLOAD` và thay hostname. Kiểm kết quả đúng ngay cả khi laptop dùng để triển khai web đã tắt, chẳng hạn thử từ thiết bị khác có mạng di động.

```bash
BASE_URL='https://omni.example.com/v1'

read -r -s -p 'Access Client ID: ' ACCESS_TEST_ID
printf '\n'
read -r -s -p 'Access Client Secret: ' ACCESS_TEST_SECRET
printf '\n'
read -r -s -p 'OmniRoute API key: ' OMNI_TEST_KEY
printf '\n'

curl --silent --show-error --max-time 45 \
  --write-out '\nHTTP %{http_code} | %{time_total}s\n' \
  "$BASE_URL/chat/completions" \
  --header "CF-Access-Client-Id: $ACCESS_TEST_ID" \
  --header "CF-Access-Client-Secret: $ACCESS_TEST_SECRET" \
  --header "Authorization: Bearer $OMNI_TEST_KEY" \
  --header 'Content-Type: application/json' \
  --data-binary "$PAYLOAD"

unset ACCESS_TEST_ID ACCESS_TEST_SECRET OMNI_TEST_KEY
```

Kiểm ba kết quả riêng:

| Ca thử | Kết quả cần thấy |
| --- | --- |
| Cả hai lớp xác thực đúng | HTTP `200`, JSON có câu trả lời, log OmniRoute có lượt gọi. |
| Bỏ hai header Access | Cloudflare chặn hoặc chuyển hướng tới trang xác thực, tùy cấu hình. OmniRoute không xử lý lượt gọi. Khi thử, giữ curl ở chế độ mặc định không theo chuyển hướng. |
| Hai header Access đúng, Bearer OmniRoute sai | Request tới gateway và OmniRoute từ chối. |

Mẫu định dạng câu trả lời bên dưới chỉ minh họa field mà website cần đọc.

```json
{
  "choices": [
    {
      "message": {
        "role": "assistant",
        "content": "Xin chào! Tôi đã sẵn sàng hỗ trợ bạn."
      }
    }
  ]
}
```

## 6. Các thay đổi cần thực hiện trên repo

Phần này là đặc tả đưa cho người sửa code. Các biến Cloudflare và cách trả lỗi dưới đây cần được cài đặt trong repo trước khi sử dụng.

### 6.1. Luồng gọi gateway dành cho website

- Từ `src/lib/ai-provider.ts`, bổ sung đường gọi OmniRoute cho chatbot với cấu hình từ môi trường server. Đọc URL, key, model và hai giá trị Access như một bộ. Khi thiếu giá trị, trả lỗi cấu hình. Chỉ gửi credential tới đúng hostname HTTPS của gateway, từ chối URL chứa credential và không tự chuyển hướng lời gọi mang secret.
- Bỏ URL ngrok cố định trong luồng triển khai này. Rà cả các giá trị đã lưu trong `SystemSetting` để tránh nhầm endpoint. Nếu các tính năng khác còn dùng `aiChatCompletion`, giữ hành vi mà chúng cần và xác nhận ảnh hưởng trước khi thay đổi hàm chung.
- Gọi `POST <BASE_URL>/chat/completions` với ba header xác thực và `Content-Type: application/json`. Để `stream: false` cho bản đầu, lấy văn bản không rỗng từ `choices[0].message.content`, xử lý cả HTTP lỗi và JSON sai định dạng.
- Với bản đầu, đặt ngưỡng thử nghiệm ví dụ **30 giây** cho toàn bộ request kể cả đọc body. Dọn timer khi kết thúc. Đối chiếu thời gian tối đa của Function đang phục vụ Server Action. Đo trên Preview và điều chỉnh theo dữ liệu thực tế.
- Phân biệt OmniRoute trả đáp án, gateway lỗi, hết thời gian và cấu hình thiếu. Khi gateway lỗi, UI báo chatbot tạm gián đoạn. Log mã lỗi, HTTP status và độ trễ theo yêu cầu, tránh ghi credential, prompt học sinh hoặc nguyên body nhạy cảm. Giữ bản đầu theo luồng chờ JSON. Hiển thị chữ dần là thay đổi riêng cần nối streaming từ gateway đến trình duyệt. [Provider tại commit đối chiếu](https://github.com/tungzuizer/school-management/blob/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e/src/lib/ai-provider.ts#L82) · [Thời gian chạy Vercel Functions](https://vercel.com/docs/functions/configuring-functions/duration) · [Streaming trên Vercel](https://vercel.com/docs/functions/streaming-functions)

### 6.2. Giữ key ở backend và làm nút kiểm tra báo đúng

- Trong `src/app/admin/ai-config/actions.ts`, kiểm phiên và vai trò phía server ở cả action đọc, lưu và thử kết nối. Quyền quản lý credential cấp hệ thống cần theo mô hình phân quyền hiện hữu của repo.
- Bỏ `apiKey` khỏi phản hồi của action đọc. Trong `page.tsx`, đổi phần hiển thị sang trạng thái đã cấu hình, đồng thời bỏ việc nạp key vào state. Khi dùng biến môi trường làm nguồn chính, giao diện chỉ cần trạng thái và phép thử cho môi trường đó. Nếu vẫn giữ thao tác lưu cho mục đích khác, kiểm quyền và giới hạn endpoint trước khi gửi credential.
- Nút thử phải gọi đường OmniRoute trực tiếp của bản triển khai. Chỉ báo đạt khi gateway trả JSON có nội dung. Xác nhận thêm bằng log OmniRoute. Kết quả fallback Gemini hoặc câu trả lời cục bộ không đạt phép thử này. [Server Actions cấu hình](https://github.com/tungzuizer/school-management/blob/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e/src/app/admin/ai-config/actions.ts) · [Trang cấu hình](https://github.com/tungzuizer/school-management/blob/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e/src/app/admin/ai-config/page.tsx)

### 6.3. Giảm phạm vi dữ liệu của chatbot bản đầu

- Trong `src/lib/ai-actions.ts`, kiểm phiên, lấy danh tính và vai trò từ server, giới hạn độ dài câu hỏi và số lượt theo tài khoản. Dùng nguồn hướng dẫn công khai để tạo ngữ cảnh. Kiểm UI và các câu hỏi gợi ý để chúng phù hợp với khả năng bản đầu.
- Ngừng gọi `getComprehensiveAIContext(query)` từ luồng chatbot hướng dẫn. Chỉ bật truy vấn nghiệp vụ sau khi có điều kiện phạm vi trường, điểm trường và quyền theo vai trò ở tầng dữ liệu. Nếu thêm KPI, backend lấy số liệu được phép xem và tính theo quy tắc nghiệp vụ. Model chỉ diễn giải những gì backend đã xác định.
- Kiểm tài khoản thử giáo viên và học sinh riêng. Kiểm trường hợp người gọi chưa đăng nhập hoặc cố yêu cầu dữ liệu ngoài quyền. Không đưa tài liệu hoặc dữ liệu cá nhân thật vào các câu hỏi nghiệm thu. [Action chat hiện tại](https://github.com/tungzuizer/school-management/blob/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e/src/lib/ai-actions.ts#L6) · [Mã truy vấn ngữ cảnh](https://github.com/tungzuizer/school-management/blob/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e/src/lib/ai-data-engine.ts#L8)

### 6.4. Build và test trên nhánh sửa

Trong checkout của repo Tùng, tạo nhánh riêng từ `main`, ví dụ `feat/omniroute-chatbot`. Chọn Node theo runtime đang dùng ở Vercel và dùng dependency từ lockfile. Cấu hình môi trường thử theo cấu hình repo. Khi xác thực hoặc tính năng cần DB, dùng DB thử có dữ liệu mẫu và phiên đăng nhập riêng. Lệnh dưới đây dành cho người triển khai sau khi sửa code.

```bash
npm ci
npm test
npm run build
```

Ghi lại kết quả từng lệnh. Test unit nên kiểm hợp đồng HTTP bằng mock ở đường gọi gateway mới, bao gồm thiếu cấu hình, lỗi xác thực, HTTP lỗi, timeout và phản hồi rỗng. Chạy Vitest xanh và build thành công chỉ xác nhận phần đó. Lời gọi thật qua gateway phải được kiểm riêng bằng mục 5 và Preview. [Các script trong package.json](https://github.com/tungzuizer/school-management/blob/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e/package.json#L5) · [Nhánh giả lập trong provider hiện tại](https://github.com/tungzuizer/school-management/blob/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e/src/lib/ai-provider.ts#L82)

## 7. Triển khai Vercel Preview

1. Xác nhận project Vercel kết nối đúng `tungzuizer/school-management`. Ghi nhánh Production và commit đang phục vụ `qlthvn.com` để biết mốc quay lại.
2. Push nhánh sửa hoặc mở PR. Kiểm Preview đang build đúng commit. Xác nhận `DATABASE_URL` của môi trường thử trỏ DB thử, các giá trị NextAuth phù hợp và đăng nhập được trên URL Preview. Repo mô tả các biến cơ bản trong `.env.example`. [Biến mẫu của repo](https://github.com/tungzuizer/school-management/blob/c8e87a7d663bcc8e66a1fd1dbfa7b1a8358e7d2e/.env.example)
3. Vào **Vercel → Project → Settings → Environment Variables**. Thêm năm biến cho Preview, ưu tiên giới hạn theo nhánh thử. Hai tên biến `CF_ACCESS_*` là tên đề xuất, phải trùng tên trong code đã sửa. Giữ các biến ở server, tránh tiền tố `NEXT_PUBLIC_`. Sau khi lưu, **redeploy Preview** để bản build mới nhận cấu hình. [Biến môi trường Vercel](https://vercel.com/docs/environment-variables) · [Áp dụng thay đổi biến bằng redeploy](https://vercel.com/docs/environment-variables/managing-environment-variables)

| Biến | Giá trị cần nhập |
| --- | --- |
| `OMNIROUTE_API_BASE` | `https://omni.example.com/v1` |
| `OMNIROUTE_API_KEY` | Key OmniRoute riêng cho Preview. |
| `OMNIROUTE_MODEL` | Model ID đã qua bài thử API. |
| `CF_ACCESS_CLIENT_ID` | Client ID của Access Service Token Preview. |
| `CF_ACCESS_CLIENT_SECRET` | Client Secret của Access Service Token Preview. |

4. Kiểm từ giao diện giáo viên. Gửi một câu hỏi hướng dẫn sử dụng và ghi giờ gửi, thời gian phản hồi, kết quả hiển thị và model tại log OmniRoute. Lặp lại với học sinh, rồi kiểm phiên không có quyền. Kiểm client không nhận API key, Access secret hay cấu hình chứa credential.
5. Khóa màn hình điện thoại và thử chat sau một khoảng chờ thực tế. Thử đổi mạng, dừng tunnel rồi khởi động lại, và reboot thiết bị nếu định chạy dài hạn. Khi gateway dừng, giao diện cần báo gián đoạn và các trang nghiệp vụ khác vẫn hoạt động. Khi gateway quay lại, gửi câu mới và đối chiếu log.

## 8. Đưa lên qlthvn.com

1. Chốt commit Preview đã qua kiểm, nhật ký đối chiếu OmniRoute và deployment Production để quay lại. Nếu Vercel chọn gói có giới hạn thời gian hoặc tải, đối chiếu với lưu lượng và độ trễ đã đo trước khi mở dùng rộng.
2. Cấp key OmniRoute và Access Service Token riêng cho Production. Cho token Production vào policy Access của hostname. Ghi ngày hết hạn và người giữ quyền xoay vòng.
3. Thiết lập năm biến ở môi trường **Production**. Merge bản đã nghiệm thu vào nhánh Vercel theo dõi. Nếu sửa biến sau khi build, redeploy đúng Production. Giữ URL trang web và cấu hình đăng nhập, DB đang chạy. Quy trình chatbot ở tài liệu này không yêu cầu seed hay migration production.
4. Trên `qlthvn.com`, kiểm đăng nhập và gửi một câu mẫu từ tài khoản thử. Đối chiếu thời điểm với log OmniRoute. Kiểm một chức năng chính của website sau deploy, chẳng hạn mở lịch dạy.
5. Nếu gặp lỗi ảnh hưởng người dùng, quay về deployment Production đã xác minh trước đó theo công cụ Vercel. Nếu chỉ gateway tạm gián đoạn, dùng thông báo lỗi của chatbot và khôi phục gateway. Khi rollback vì sự cố credential, xử lý thu hồi hoặc xoay vòng riêng. Rollback chỉ đổi bản triển khai. [Môi trường Vercel](https://vercel.com/docs/deployments/environments) · [Quản lý deployment](https://vercel.com/docs/deployments/managing-deployments)

## 9. Vận hành và xử lý lỗi

### 9.1. Giữ hai tiến trình trên điện thoại

Trong lúc thử, mở hai phiên Termux để dễ xem log. Một phiên chạy `omniroute`. Một phiên chạy `cloudflared tunnel run --token-file "$HOME/.cloudflared/qlthvn-tunnel.token"`. Sau khi hai phiên chạy ổn định, dùng chế độ pin phù hợp cho Termux và thử `termux-wake-lock`. Nếu cần tự khởi động, dùng Termux:Boot cùng nguồn cài với Termux chính, mở ứng dụng một lần rồi cấu hình script khởi chạy **cả hai** tiến trình. Kiểm trên máy thật sau khi khóa màn hình, reboot và đổi mạng. Wakelock và tự khởi động phụ thuộc thiết bị. [Termux Headless Setup](https://github.com/cheaper-inference/OmniRoute/blob/release/v3.8.55/docs/guides/TERMUX_GUIDE.md) · [Termux:Boot](https://github.com/termux/termux-boot)

Trong log vận hành, ghi thời điểm, trạng thái, model, độ trễ và mã yêu cầu nếu có. Theo dõi lỗi hết quota, lỗi Access và ngày hết hạn token. Khi điện thoại đổi mạng, kiểm cả connector lẫn API ngoài từ một thiết bị khác. Chọn người có quyền mở dashboard, quay vòng key và khôi phục khi gặp lỗi.

### 9.2. Chẩn đoán theo điểm đứt

| Dấu hiệu | Kiểm tra hoặc xử lý |
| --- | --- |
| Nội bộ `127.0.0.1:20128` không phản hồi | Kiểm tiến trình OmniRoute, cổng thật, Node và lỗi native module trong Termux. |
| Cloudflare báo tunnel không có kết nối hoặc lỗi `1033` | Kiểm `cloudflared`, mạng điện thoại và tunnel token. |
| Cloudflare báo `502` khi connector đang Healthy | Kiểm địa chỉ origin của route và gọi OmniRoute ngay trong Termux. |
| API trả HTML đăng nhập hoặc từ chối ngay ở Cloudflare | Kiểm hostname của Access application, policy Service Auth và cả hai header. Kiểm ngày hết hạn của token. |
| Access cho qua nhưng OmniRoute trả `401` hoặc `403` | Kiểm Bearer key, trạng thái key và quyền/key scope cho model đang gọi. |
| Tên model không đúng hoặc lỗi upstream | Thử model trực tiếp trong OmniRoute. Chép model ID đúng. Kiểm credential và quota của provider. |
| API ngoài chạy nhưng Preview lỗi | Kiểm commit đã deploy, bộ biến đúng nhánh, đã redeploy, cấu hình DB cũ, URL HTTPS, header Access và timeout. |
| Web hiện đáp án nhưng log OmniRoute không có lượt gọi | Kiểm đang gọi gateway khác hoặc đi vào fallback. Dùng timestamp và phép thử với tunnel dừng để xác định. |
| API và log có câu trả lời nhưng khung chat trống | Kiểm JSON có `choices[0].message.content`, Server Action trả đúng hợp đồng và widget xử lý trạng thái trên client. |

[Chẩn đoán Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/troubleshooting/) · [API reference OmniRoute](https://github.com/cheaper-inference/OmniRoute/wiki/API-Reference)

## 10. Biên bản nghiệm thu

Điền khi chạy thật. Ghi mã lỗi và link deployment nếu có, tránh đính kèm token, cookie, key hoặc dữ liệu học sinh.

| Hạng mục | Kết quả cần đạt | Kết quả thực tế |
| --- | --- | --- |
| Phiên bản điện thoại | Ghi Android, Termux, Node, OmniRoute và cloudflared. | Chưa đo |
| API nội bộ | Key đúng trả JSON có văn bản. Key sai bị từ chối. | Chưa thử |
| API HTTPS từ ngoài | Có đáp án và log OmniRoute. Thiếu Access hoặc sai Bearer bị từ chối ở lớp tương ứng. | Chưa thử |
| Code và build | Build và test đạt trên commit đã ghi, với kết quả thật của từng lệnh. | Chưa chạy |
| Preview | Giáo viên và học sinh thử thành công theo phạm vi bản đầu, phiên thiếu quyền bị từ chối. | Chưa triển khai |
| Vòng đời điện thoại | Khóa màn hình, đổi mạng và khởi động lại đã được kiểm. | Chưa thử |
| Sự cố giả lập | Tunnel dừng thì chatbot báo gián đoạn. Tunnel chạy lại thì yêu cầu mới thành công. | Chưa thử |
| Production | Website nhận commit đã duyệt, đăng nhập và gửi câu mẫu có log gateway. | Chưa triển khai |
| Quay lại phiên bản cũ | Ghi deployment trước và người chịu trách nhiệm xử lý. | Chưa xác minh |
