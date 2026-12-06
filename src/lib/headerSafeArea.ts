/** Android 설치형 앱이 상단 safe-area를 0으로 보고해도 최소 여백을 확보한다. */
export function installHeaderSafeAreaFallback(): () => void {
  const standalone = window.matchMedia("(display-mode: standalone)");
  const root = document.documentElement;
  const update = () => {
    if (/Android/i.test(navigator.userAgent) && standalone.matches) {
      root.setAttribute("data-android-pwa", "true");
    } else {
      root.removeAttribute("data-android-pwa");
    }
  };

  update();
  standalone.addEventListener("change", update);
  window.addEventListener("pageshow", update);
  document.addEventListener("visibilitychange", update);
  return () => {
    standalone.removeEventListener("change", update);
    window.removeEventListener("pageshow", update);
    document.removeEventListener("visibilitychange", update);
    root.removeAttribute("data-android-pwa");
  };
}
