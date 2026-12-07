# JP ES Form Assistant 2.1.1

**日本語** | [English](README.en.md) | [简体中文](README.zh-CN.md)

日本の就職活動で使うエントリーシート（ES）の回答案を、手元の Markdown 素材から作る Chrome 拡張機能です。氏名・電話番号・住所・学歴・資格など、登録済みの個人資料もサイドパネルからコピーできます。

**v2.1.0** 抽出精度と生成の信頼性を大きく改善しました。文字数カウンターの表記ゆれ（残りN字・裸の N/M・英語表記など）に対応し、設問の補足説明（aria-describedby）を生成に渡すようになりました。ラジオ／チェックボックスはグループ化され、選択肢も表示されます。生成結果は下書きとして保持され（別ページの下書きは明示）、空回答は「素材不足」として数え、矛盾する文字数指定は送信前に検出します。電話番号は形式を自動で整え、素材の重複タイトルや文字コードの問題も検出します。**ネイティブホストが変わったため、インストールスクリプトの再実行が必要です。**

## 使い方

1. Chrome で応募フォームを開き、拡張機能のアイコンからサイドパネルを表示します。
2. 「素材」で UTF-8 の `.md` ファイルを取り込みます。取り込んだ原文はプレビュー・コピー・削除ができ、同名のファイルを選ぶと差し替わります。`#`〜`###` の見出しに沿って、見出しの階層と本文が索引化されます。
3. 「フォームを分析」を押します。設問、フィールドの種類、名前、ID、プレースホルダー、文字数条件がフォーム順に表示されます。その一覧と Markdown の索引を使って、Codex が回答案を生成します。「モデル」と「推論の強さ（effort）」で設定を変更できます。「デフォルト」はインストール済みの Codex CLI の既定値を使います。
4. 回答案と引用した素材を確認します。文字数は拡張機能が数え、上限を超えると赤、下限に満たないと黄で表示します。各欄の「回答をコピー」でコピーし、自分で応募フォームへ貼り付けます。「再生成」では対象の欄だけを、現在の素材で再生成できます。

「資料編集」で個人資料を更新して「保存」すると、「コピー」タブから選べます。旧版の保存済み資料、電話番号の分割・国際形式、住所や氏名の結合も引き続き利用できます。Codex が検出できないと分析ボタンが無効になり、コピー機能と素材のプレビューは利用できます。Host のセットアップ後は「Codex を再検出」を押します。生成に失敗した場合も抽出済みの欄が残り、素材から必要な部分を手動でコピーできます。

## Chrome にインストール

1. このフォークをクローンします。

   ```bash
   git clone https://github.com/takko9ei/jp-es-assistant.git
   ```

2. Chrome の `chrome://extensions/` でデベロッパーモードを有効にし、「パッケージ化されていない拡張機能を読み込む」から `smart-formfilled-chrome/` を選びます。

拡張機能 ID は `kbjamkkcihacdimbicccmbnjjcdlaihk` に固定されています。

ローカルの `file://` ページで「フォームを分析」を使う前に、`chrome://extensions/` でこの拡張機能の「詳細」を開き、「ファイルの URL へのアクセスを許可する」をオンにしてください。`https://` の本番 ES サイトでは、この設定は不要です。

## 事前準備：Node.js と Codex CLI

回答案の生成は、**Chrome を使う同じコンピューター**上で、あなたの Codex CLI を使って行います。拡張機能だけでも個人資料のコピーと素材のプレビューは使えますが、「フォームを分析」で回答を生成するには、次の 2 つを先にインストールしてください。どちらも無料で、所要時間は合わせて 10 分ほどです。

### 1. Node.js 22 以降

Native Messaging Host（後述）の実行に必要です。

#### macOS

どちらか一方の方法でインストールします。

- **公式インストーラー**：[nodejs.org](https://nodejs.org/) から LTS 版の `.pkg` をダウンロードして実行します。
- **Homebrew**：

  ```bash
  brew install node@22
  ```

#### Windows

どちらか一方の方法でインストールします。

- **公式インストーラー**：[nodejs.org](https://nodejs.org/) から LTS 版の `.msi` をダウンロードして実行します（`PATH` への追加は既定で有効です）。
- **winget**（PowerShell またはコマンドプロンプト）：

  ```powershell
  winget install OpenJS.NodeJS.LTS
  ```

#### 確認

インストール後に**新しい**ターミナル（macOS は「ターミナル」、Windows は PowerShell）を開いて、次を実行します。

```bash
node --version
```

`v22` 以降が表示されれば成功です。古いターミナルを開いたままでは `PATH` が反映されず「コマンドが見つからない」と表示されることがあります。その場合はターミナルを開き直してください。

### 2. Codex CLI

回答の生成エンジンです。利用には ChatGPT アカウントでのログインが必要です（Codex は ChatGPT の有料・無料プランの範囲で動作し、利用量はアカウントの Codex 利用枠を消費します）。

#### インストール

Node.js を入れたあと、ターミナルで実行します。

```bash
npm install -g @openai/codex
```

macOS では Homebrew でもインストールできます。

```bash
brew install --cask codex
```

#### 確認とログイン

```bash
codex --version
codex login
```

`codex login` を実行するとブラウザが開くので、自分の ChatGPT アカウントでサインインします。ブラウザが開けない環境（リモートマシンなど）では、デバイスコード方式も使えます。

```bash
codex login --device-auth
```

表示された URL（`https://auth.openai.com/codex/device`）を手元のブラウザで開き、ログインしてワンタイムコードを入力します。

ログイン状態は次で確認できます。

```bash
codex login status
```

ログイン情報は `~/.codex/auth.json` に保存され、CLI を再インストールしても消えません。ただし、ChatGPT 側で「すべてのデバイスからログアウト」を行うとこのログインも失効します。その場合は `codex login` を再実行してください。

空の回答は、本文と引用を空にし、文字数を 0 として、モデルからの理由または見直し案内を表示します。未回答は生成エラーとは別です。Native Messaging の完了フレーム（`status: "done"`）では、従来の `answered` は空を含む受理件数、`nonblank` は本文のある件数です。サイドパネルは旧 Host とも接続できるよう、受け取った本文から表示件数を数えます。

## Native Messaging Host をインストール

事前準備が済んだら、クローン先で Host の登録スクリプトを実行します。

### macOS

```bash
./native-host/install-macos.sh
```

スクリプトは現在の端末の Node.js と `PATH` をランチャーに記録し、Host マニフェストを `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/` に登録します。

### Windows

```powershell
.\native-host\install-windows.ps1
```

コマンドは PowerShell で実行します。スクリプトは `%LOCALAPPDATA%\JP ES Assistant\NativeMessagingHosts\` に Host をインストールし、`HKCU\Software\Google\Chrome\NativeMessagingHosts` に登録します。Node.js と Codex CLI は Chrome からも見えるユーザーまたはシステムの `PATH` に入れてください。`PATH` を変更した直後は Chrome を完全に終了してから開き直します。

Host は既定で固定 ID からの接続を受け付けます。別の ID を使う場合は、macOS では位置引数、Windows では `-ExtensionId` で指定できます。Host の更新後はインストールコマンドを再実行し、サイドパネルを開き直すか「Codex を再検出」を押します。macOS では Node.js の場所や `PATH` を変更した場合も再実行します。 [Chrome の Native Messaging 仕様](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)

## 3 層の構成とデータの扱い

| 層 | 役割 |
| --- | --- |
| Chrome サイドパネル | 個人資料と Markdown を `chrome.storage.local` に保存。フォーム一覧と回答案の表示、文字数の計測、クリップボードへのコピーを担当。 |
| 読み取り専用の抽出スクリプト | 分析ボタンを押したときだけ、アクティブタブの `input`、`textarea`、`select` から構造を取得。同一オリジンの iframe とアクセス可能な Shadow DOM を含む。 |
| Node.js Native Messaging Host | `codex --version` で起動を確認。フォームを最大 8 欄ずつに分け、各バッチにすべての素材を渡す。2 バッチ目以降には、それまでに引用された素材のタイトル一覧も渡す。回答の JSON スキーマを検証し、完了したバッチから順に結果を返す。1 バッチの制限は 600 秒。 |

サイドパネルは生成の経過時間を 30 秒ごとに更新します。回答案はフォーム順に並び、生成が完了した欄からコピーできます。生成を待つ欄には待機中と表示され、失敗した欄には理由が表示されます。失敗した欄は個別に再生成できます。

生成がタイムアウトした場合や CLI が失敗した場合、サイドパネルに stderr の診断概要が表示されます。`host.log` には実行日時、引数、欄数、素材数、経過時間、終了コード、および stdout と stderr の末尾各 4 KB から抽出した CLI の診断情報を 1 回の呼び出しにつき 1 行記録します。素材本文、設問、回答はログの対象外です。

- macOS `~/Library/Logs/JP-ES-Assistant/host.log`
- Windows `%LOCALAPPDATA%\JP ES Assistant\host.log`
- Linux `${XDG_STATE_HOME:-$HOME/.local/state}/jp-es-assistant/host.log`

**拡張機能は応募フォームの DOM や入力欄を変更しません。** ページへの入力は利用者が手動で行います。入力済みの値や、個人資料タブの保存内容は分析タスクに含まれません。フォームの設問・構造と取り込んだ Markdown の本文は、生成時に利用者の Codex CLI を経由して Codex に送信されます。

クロスオリジン iframe、閉じた Shadow DOM、Chrome の内部ページは抽出対象外です。非表示、無効、読み取り専用の欄と、パスワードやファイル選択などの特殊な欄は省きます。設問との結び付けはラベル、ARIA 属性、周囲のテキストから推定するため、一覧で確認してください。文中の文字数条件には Unicode コードポイント数、HTML の `maxlength` にはブラウザーと同じ UTF-16 コード単位を使います。

## 開発者向け検証

Linux で Node.js と拡張機能を読み込める Chrome for Testing または Chromium を用意します。Playwright はテスト実行にだけ使います。

```bash
test_dir=$(mktemp -d)
npm install --prefix "$test_dir" playwright-core
export NODE_PATH="$test_dir/node_modules"
export CHROME_PATH=/path/to/chrome

node tests/native.cjs
node tests/extraction.cjs
node tests/browser.cjs
# Codex でログイン済みの場合に実際の CLI を使って検証
node tests/browser.cjs --codex
```

ブラウザーテストは一時プロファイルを使います。自作のフォームで設問、字数、欄の順序を比較し、フォームの値、DOM、イベントに対する無変更も確認します。通常のテストは模擬 CLI を使い、フォームの 1 ページは `file://` でも開きます。70 欄のフォームではバッチごとの表示、コピー、失敗時の挙動も確認します。`--codex` は開発機にインストールされた CLI と架空の Markdown 素材を使います。

## フォークについて

本リポジトリは、上流の JP ES Assistant の個人資料管理を引き継ぎ、Markdown 素材庫、読み取り専用のフォーム分析、Codex 連携を加えた独自の改修版です。 [上流の JP ES Assistant](https://github.com/yuki2002penguin/JP-ES-assistant)
