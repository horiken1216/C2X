// ツールバーのアイコンをクリックしたら変換ページをタブで開く。
// (ポップアップだとファイル選択ダイアログでポップアップが閉じる環境があるため)
chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL("converter.html") });
});
