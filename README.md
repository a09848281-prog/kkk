# NOVA GEO INTELLIGENCE

Browser-only visual research prototype. Hosted on GitHub Pages.

## 実装方針

- JavaScript modules + browser APIs
- WASM CPU inference only; no GPU inference backend is used.
- Local image preview, edge/color/brightness metrics and detailed EXIF/XMP/IPTC parsing with Exifr.
- GPS coordinates are parsed locally and remain hidden until the user explicitly chooses to display the photo's own metadata location on the map.
- Optional OpenCV.js WASM ORB keypoint extraction, with multiple CDN fallbacks and runtime readiness checks.
- Optional DINOv2-small through Transformers.js + ONNX Runtime Web using the WASM device and quantized q8 weights.
- Visual similarity ranking against a small catalog of public landmarks.
- Leaflet + OpenStreetMap, up to zoom level 19, with ranked candidates focused at street level.
- GitHub Actions validates JavaScript syntax and deploys the static site to GitHub Pages.

## GitHub Pages の初回設定

GitHub Pagesの作成権限はこのリポジトリ連携から付与できないため、初回のみリポジトリ管理者による設定が必要です。

1. リポジトリの Settings → Pages を開きます。
2. Build and deployment の Source を GitHub Actions にします。
3. Actions → Deploy NOVA GEO to GitHub Pages を開き、Run workflow を実行します（または main に次の変更をpushします）。

設定後は main へのpushで自動デプロイします。

## 使い方

1. GitHub Pages の公開が完了したらサイトを開きます。
2. JPEG / PNG / WebP / AVIF 画像を選択します。画像はブラウザ内だけで扱います。
3. 「画像をローカル解析」で寸法・エッジ密度・色の多様性・平均輝度・詳細なEXIF/XMP/IPTCを確認します。
4. GPS座標が含まれる写真では、専用ボタンを押すと座標が表示され、地図上にピンを表示します。初期状態ではGPS座標は隠されています。
5. 必要に応じて「ORB特徴点解析」でOpenCV.jsを読み込みます。
6. 「WASM AIモデルを読み込む」または「公開ランドマークと比較」を実行します。ダウンロードは実際のバイト数と進捗率を表示します。

## 初回ロードと端末負荷

DINOv2-smallのONNXモデルは大きく、初回ダウンロード量は量子化済みモデル・ランタイム・関連ファイルにより変わります。大きなダウンロードが発生するため、Wi-Fi環境を推奨します。モデルはブラウザキャッシュに保存されることがあります。iPadやスマートフォンではメモリ・熱・ブラウザのタブ制限により時間がかかったり、実行できない場合があります。OpenCV.jsも初回にWASMランタイムをダウンロードします。

## 重要な制約

- このプロトタイプは一般的な写真から世界中の撮影座標を直接予測するものではありません。
- DINOv2の類似度は参照画像との視覚的な近さであり、撮影地点の確率やGPS精度ではありません。
- 現在の参照データベースは、登録済みの公開ランドマークのみです。私有地・個人宅・個人の居場所を特定する用途には設計されていません。
- 画像本体を外部へアップロードしません。AIモデルの取得先（Hugging Face）と公開参照画像の取得先（Wikimedia Commons）、地図タイル（OpenStreetMap）には通信が発生します。
- EXIF/GPS情報は写真を選んだ端末内だけで解析します。JPEG/TIFF/PNG/HEIC/AVIFのメタデータ読み取りに対応しています。座標は初期状態で隠され、専用ボタンを押したときにだけ地図へ表示されます。
- 公開参照画像の利用条件は、各ファイルのWikimedia Commonsページで確認してください。

## 技術

- Transformers.js: https://github.com/huggingface/transformers.js
- Xenova/dinov2-small: https://huggingface.co/Xenova/dinov2-small
- ONNX Runtime Web: https://onnxruntime.ai/docs/get-started/with-javascript/web.html
- OpenCV.js: https://docs.opencv.org/4.x/d5/d10/tutorial_js_root.html
- Leaflet: https://leafletjs.com/
- Wikimedia Commons API: https://commons.wikimedia.org/wiki/Commons:API
- OpenStreetMap: https://www.openstreetmap.org/copyright

## Development

No build step or server is required. Open via a local static HTTP server or use GitHub Pages. Opening index.html directly with file:// may block module imports and fetch requests.
