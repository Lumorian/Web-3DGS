/* ===== M03 界面UI与本地化 =====
 * 物理拆分模块 (M03)
 * 原始范围: index.js 第 80486~82109 行  (源: index.bundle-legacy.js)
 * 加载方式: 经典 <script> 顺序加载，与相邻模块共享全局作用域
 * 改动约定: 可直接编辑本文件；自研改动标 ★ 并同步 CUSTOM_PATCHES.md
 */
const observe = (events, target) => {
    const members = new Set(Object.keys(target));
    return new Proxy(target, {
        set(target, property, value, receiver) {
            // prevent setting symbol properties
            if (typeof property === 'symbol') {
                console.error('Cannot set symbol property on target');
                return false;
            }
            // not allowed to set a new value on target
            if (!members.has(property)) {
                console.error('Cannot set new property on target');
                return false;
            }
            // set and fire event if value changed
            if (target[property] !== value) {
                const prev = target[property];
                target[property] = value;
                events.fire(`${property}:changed`, value, prev);
            }
            return true;
        }
    });
};

var deJson = {
	"settings.performance-mode": "Leistungsmodus",
	"settings.gaming-controls": "Gaming-Steuerung",
	"settings.show-annotations": "Anmerkungen anzeigen",
	"settings.frame": "Einpassen",
	"settings.reset": "Zurücksetzen",
	"tooltip.play": "Wiedergabe",
	"tooltip.pause": "Pause",
	"tooltip.orbit-camera": "Umlaufkamera",
	"tooltip.fly-camera": "Flugkamera",
	"tooltip.walk-mode": "Gehmodus",
	"tooltip.reset-camera": "Kamera zurücksetzen",
	"tooltip.frame-scene": "Szene einpassen",
	"tooltip.show-collision": "Kollision anzeigen",
	"tooltip.settings": "Einstellungen",
	"tooltip.help": "Hilfe",
	"tooltip.enter-ar": "AR starten",
	"tooltip.enter-vr": "VR starten",
	"tooltip.fullscreen": "Vollbild",
	"help.tab.desktop": "Desktop",
	"help.tab.touch": "Touch",
	"help.section.orbit": "Umlaufmodus",
	"help.section.fly": "Flugmodus",
	"help.section.walk": "Gehmodus",
	"help.section.modes": "Modus wechseln",
	"help.action.orbit": "Umkreisen",
	"help.action.pan": "Schwenken",
	"help.action.zoom": "Zoomen",
	"help.action.set-focus": "Fokus setzen",
	"help.action.fly-to": "Fliegen zu",
	"help.action.fly-to-point": "Zum Punkt fliegen",
	"help.action.walk-to": "Gehen zu",
	"help.action.look-around": "Umsehen",
	"help.action.move": "Bewegen",
	"help.action.vertical": "Vertikal",
	"help.action.jump": "Springen",
	"help.action.run-slow": "Rennen / Gehen",
	"help.action.focus-point": "Fokuspunkt",
	"help.action.frame-scene": "Szene einpassen",
	"help.action.reset-camera": "Kamera zurücksetzen",
	"help.action.orbit-mode": "Umlaufmodus",
	"help.action.fly-mode": "Flugmodus",
	"help.action.toggle-walk": "Gehen umschalten",
	"help.action.toggle-gaming": "Gaming-Steuerung umschalten",
	"help.action.show-collision": "Kollision anzeigen",
	"help.action.play-pause": "Wiedergabe / Pause",
	"help.action.toggle-help": "Hilfe umschalten",
	"help.action.exit-cancel": "Beenden / Abbrechen",
	"help.key.left-click": "Linksklick",
	"help.key.left-click-drag": "Linksklick + Ziehen",
	"help.key.right-click-drag": "Rechtsklick + Ziehen",
	"help.key.mouse-wheel": "Mausrad",
	"help.key.mouse": "Maus",
	"help.key.double-click": "Doppelklick",
	"help.key.double-tap": "Doppeltippen",
	"help.key.tap": "Tippen",
	"help.key.touch-drag": "Berühren + Ziehen",
	"help.key.one-finger-drag": "Mit einem Finger ziehen",
	"help.key.two-finger-drag": "Mit zwei Fingern ziehen",
	"help.key.pinch": "Zwei-Finger-Zoom",
	"help.key.pinch-two-finger": "Zwei-Finger-Zoom / Ziehen",
	"help.key.joystick": "Joystick",
	"help.key.shift-ctrl": "Umschalt / Strg",
	"help.key.space": "Leertaste",
	"help.key.esc": "Esc",
	"xr-modal.title": "WebGL erforderlich",
	"xr-modal.message": "AR und VR werden vom WebGPU-Renderer nicht unterstützt. Mit OK wird der Viewer mit WebGL neu geladen.",
	"xr-modal.cancel": "Abbrechen",
	"xr-modal.ok": "OK",
	"walk-hint.desktop": "Zum Gehen klicken. WASD für freie Bewegung.",
	"walk-hint.touch-tap": "Zum Gehen tippen. Ziehen, um sich umzusehen.",
	"walk-hint.touch-gaming": "Mit dem Joystick bewegen. Ziehen, um sich umzusehen. Zum Springen tippen."
};

var enJson = {
	"settings.performance-mode": "Performance Mode",
	"settings.gaming-controls": "Gaming Controls",
	"settings.show-annotations": "Show Annotations",
	"settings.frame": "Frame",
	"settings.reset": "Reset",
	"tooltip.play": "Play",
	"tooltip.pause": "Pause",
	"tooltip.orbit-camera": "Orbit Camera",
	"tooltip.fly-camera": "Fly Camera",
	"tooltip.walk-mode": "Walk Mode",
	"tooltip.reset-camera": "Reset Camera",
	"tooltip.frame-scene": "Frame Scene",
	"tooltip.show-collision": "Show Collision",
	"tooltip.settings": "Settings",
	"tooltip.help": "Help",
	"tooltip.enter-ar": "Enter AR",
	"tooltip.enter-vr": "Enter VR",
	"tooltip.fullscreen": "Fullscreen",
	"help.tab.desktop": "Desktop",
	"help.tab.touch": "Touch",
	"help.section.orbit": "Orbit Mode",
	"help.section.fly": "Fly Mode",
	"help.section.walk": "Walk Mode",
	"help.section.modes": "Mode Switching",
	"help.action.orbit": "Orbit",
	"help.action.pan": "Pan",
	"help.action.zoom": "Zoom",
	"help.action.set-focus": "Set Focus",
	"help.action.fly-to": "Fly To",
	"help.action.fly-to-point": "Fly to Point",
	"help.action.walk-to": "Walk To",
	"help.action.look-around": "Look Around",
	"help.action.move": "Move",
	"help.action.vertical": "Vertical",
	"help.action.jump": "Jump",
	"help.action.run-slow": "Run / Slow",
	"help.action.focus-point": "Focus Point",
	"help.action.frame-scene": "Frame Scene",
	"help.action.reset-camera": "Reset Camera",
	"help.action.orbit-mode": "Orbit Mode",
	"help.action.fly-mode": "Fly Mode",
	"help.action.toggle-walk": "Toggle Walk",
	"help.action.toggle-gaming": "Toggle Gaming Controls",
	"help.action.show-collision": "Show Collision",
	"help.action.play-pause": "Play / Pause",
	"help.action.toggle-help": "Toggle Help",
	"help.action.exit-cancel": "Exit / Cancel",
	"help.key.left-click": "Left Click",
	"help.key.left-click-drag": "Left Click + Drag",
	"help.key.right-click-drag": "Right Click + Drag",
	"help.key.mouse-wheel": "Mouse Wheel",
	"help.key.mouse": "Mouse",
	"help.key.double-click": "Double-click",
	"help.key.double-tap": "Double-tap",
	"help.key.tap": "Tap",
	"help.key.touch-drag": "Touch + Drag",
	"help.key.one-finger-drag": "One Finger Drag",
	"help.key.two-finger-drag": "Two Finger Drag",
	"help.key.pinch": "Pinch",
	"help.key.pinch-two-finger": "Pinch / Two Finger Drag",
	"help.key.joystick": "Joystick",
	"help.key.shift-ctrl": "Shift / Ctrl",
	"help.key.space": "Space",
	"help.key.esc": "Esc",
	"xr-modal.title": "WebGL Required",
	"xr-modal.message": "AR and VR are not supported on the WebGPU renderer. Pressing OK will reload the viewer with WebGL.",
	"xr-modal.cancel": "Cancel",
	"xr-modal.ok": "OK",
	"walk-hint.desktop": "Click to walk. WASD to move freely.",
	"walk-hint.touch-tap": "Tap to walk. Drag to look around.",
	"walk-hint.touch-gaming": "Use the joystick to move. Drag to look around. Tap to jump."
};

var esJson = {
	"settings.performance-mode": "Modo rendimiento",
	"settings.gaming-controls": "Controles de juego",
	"settings.show-annotations": "Mostrar anotaciones",
	"settings.frame": "Encuadrar",
	"settings.reset": "Restablecer",
	"tooltip.play": "Reproducir",
	"tooltip.pause": "Pausar",
	"tooltip.orbit-camera": "Cámara orbital",
	"tooltip.fly-camera": "Cámara de vuelo",
	"tooltip.walk-mode": "Modo caminar",
	"tooltip.reset-camera": "Restablecer cámara",
	"tooltip.frame-scene": "Encuadrar escena",
	"tooltip.show-collision": "Mostrar colisión",
	"tooltip.settings": "Ajustes",
	"tooltip.help": "Ayuda",
	"tooltip.enter-ar": "Entrar en AR",
	"tooltip.enter-vr": "Entrar en VR",
	"tooltip.fullscreen": "Pantalla completa",
	"help.tab.desktop": "Escritorio",
	"help.tab.touch": "Táctil",
	"help.section.orbit": "Modo orbital",
	"help.section.fly": "Modo vuelo",
	"help.section.walk": "Modo caminar",
	"help.section.modes": "Cambio de modo",
	"help.action.orbit": "Orbitar",
	"help.action.pan": "Desplazar",
	"help.action.zoom": "Zoom",
	"help.action.set-focus": "Fijar foco",
	"help.action.fly-to": "Volar a",
	"help.action.fly-to-point": "Volar al punto",
	"help.action.walk-to": "Caminar a",
	"help.action.look-around": "Mirar alrededor",
	"help.action.move": "Mover",
	"help.action.vertical": "Vertical",
	"help.action.jump": "Saltar",
	"help.action.run-slow": "Correr / Lento",
	"help.action.focus-point": "Punto focal",
	"help.action.frame-scene": "Encuadrar escena",
	"help.action.reset-camera": "Restablecer cámara",
	"help.action.orbit-mode": "Modo orbital",
	"help.action.fly-mode": "Modo vuelo",
	"help.action.toggle-walk": "Alternar caminar",
	"help.action.toggle-gaming": "Alternar controles de juego",
	"help.action.show-collision": "Mostrar colisión",
	"help.action.play-pause": "Reproducir / Pausar",
	"help.action.toggle-help": "Alternar ayuda",
	"help.action.exit-cancel": "Salir / Cancelar",
	"help.key.left-click": "Clic izquierdo",
	"help.key.left-click-drag": "Clic izquierdo + arrastrar",
	"help.key.right-click-drag": "Clic derecho + arrastrar",
	"help.key.mouse-wheel": "Rueda del ratón",
	"help.key.mouse": "Ratón",
	"help.key.double-click": "Doble clic",
	"help.key.double-tap": "Doble toque",
	"help.key.tap": "Toque",
	"help.key.touch-drag": "Toque + arrastrar",
	"help.key.one-finger-drag": "Arrastre con un dedo",
	"help.key.two-finger-drag": "Arrastre con dos dedos",
	"help.key.pinch": "Pellizcar",
	"help.key.pinch-two-finger": "Pellizcar / Arrastre con dos dedos",
	"help.key.joystick": "Joystick",
	"help.key.shift-ctrl": "Mayús / Ctrl",
	"help.key.space": "Espacio",
	"help.key.esc": "Esc",
	"xr-modal.title": "Se requiere WebGL",
	"xr-modal.message": "AR y VR no son compatibles con el renderizador WebGPU. Al pulsar OK se recargará el visor con WebGL.",
	"xr-modal.cancel": "Cancelar",
	"xr-modal.ok": "OK",
	"walk-hint.desktop": "Haz clic para caminar. WASD para moverte libremente.",
	"walk-hint.touch-tap": "Toca para caminar. Arrastra para mirar alrededor.",
	"walk-hint.touch-gaming": "Usa el joystick para moverte. Arrastra para mirar. Toca para saltar."
};

var frJson = {
	"settings.performance-mode": "Mode performance",
	"settings.gaming-controls": "Commandes de jeu",
	"settings.show-annotations": "Afficher les annotations",
	"settings.frame": "Cadrer",
	"settings.reset": "Réinitialiser",
	"tooltip.play": "Lecture",
	"tooltip.pause": "Pause",
	"tooltip.orbit-camera": "Caméra orbitale",
	"tooltip.fly-camera": "Caméra volante",
	"tooltip.walk-mode": "Mode marche",
	"tooltip.reset-camera": "Réinitialiser la caméra",
	"tooltip.frame-scene": "Cadrer la scène",
	"tooltip.show-collision": "Afficher les collisions",
	"tooltip.settings": "Paramètres",
	"tooltip.help": "Aide",
	"tooltip.enter-ar": "Entrer en AR",
	"tooltip.enter-vr": "Entrer en VR",
	"tooltip.fullscreen": "Plein écran",
	"help.tab.desktop": "Bureau",
	"help.tab.touch": "Tactile",
	"help.section.orbit": "Mode orbital",
	"help.section.fly": "Mode vol",
	"help.section.walk": "Mode marche",
	"help.section.modes": "Changement de mode",
	"help.action.orbit": "Orbiter",
	"help.action.pan": "Panoramique",
	"help.action.zoom": "Zoom",
	"help.action.set-focus": "Définir le focus",
	"help.action.fly-to": "Voler vers",
	"help.action.fly-to-point": "Voler vers le point",
	"help.action.walk-to": "Marcher vers",
	"help.action.look-around": "Regarder autour",
	"help.action.move": "Se déplacer",
	"help.action.vertical": "Vertical",
	"help.action.jump": "Sauter",
	"help.action.run-slow": "Courir / Lent",
	"help.action.focus-point": "Point focal",
	"help.action.frame-scene": "Cadrer la scène",
	"help.action.reset-camera": "Réinitialiser la caméra",
	"help.action.orbit-mode": "Mode orbital",
	"help.action.fly-mode": "Mode vol",
	"help.action.toggle-walk": "Basculer la marche",
	"help.action.toggle-gaming": "Basculer les commandes de jeu",
	"help.action.show-collision": "Afficher les collisions",
	"help.action.play-pause": "Lecture / Pause",
	"help.action.toggle-help": "Basculer l'aide",
	"help.action.exit-cancel": "Quitter / Annuler",
	"help.key.left-click": "Clic gauche",
	"help.key.left-click-drag": "Clic gauche + glisser",
	"help.key.right-click-drag": "Clic droit + glisser",
	"help.key.mouse-wheel": "Molette",
	"help.key.mouse": "Souris",
	"help.key.double-click": "Double clic",
	"help.key.double-tap": "Double tape",
	"help.key.tap": "Tape",
	"help.key.touch-drag": "Toucher + glisser",
	"help.key.one-finger-drag": "Glisser à un doigt",
	"help.key.two-finger-drag": "Glisser à deux doigts",
	"help.key.pinch": "Pincer",
	"help.key.pinch-two-finger": "Pincer / Glisser à deux doigts",
	"help.key.joystick": "Joystick",
	"help.key.shift-ctrl": "Maj / Ctrl",
	"help.key.space": "Espace",
	"help.key.esc": "Échap",
	"xr-modal.title": "WebGL requis",
	"xr-modal.message": "L'AR et la VR ne sont pas prises en charge par le moteur de rendu WebGPU. Cliquer sur OK rechargera le visualiseur avec WebGL.",
	"xr-modal.cancel": "Annuler",
	"xr-modal.ok": "OK",
	"walk-hint.desktop": "Cliquez pour marcher. WASD pour vous déplacer librement.",
	"walk-hint.touch-tap": "Tapez pour marcher. Glissez pour regarder autour.",
	"walk-hint.touch-gaming": "Utilisez le joystick pour vous déplacer. Glissez pour regarder. Tapez pour sauter."
};

var jaJson = {
	"settings.performance-mode": "パフォーマンスモード",
	"settings.gaming-controls": "ゲームコントロール",
	"settings.show-annotations": "注釈を表示",
	"settings.frame": "フィット",
	"settings.reset": "リセット",
	"tooltip.play": "再生",
	"tooltip.pause": "一時停止",
	"tooltip.orbit-camera": "オービットカメラ",
	"tooltip.fly-camera": "フライカメラ",
	"tooltip.walk-mode": "ウォークモード",
	"tooltip.reset-camera": "カメラをリセット",
	"tooltip.frame-scene": "シーンにフィット",
	"tooltip.show-collision": "コリジョンを表示",
	"tooltip.settings": "設定",
	"tooltip.help": "ヘルプ",
	"tooltip.enter-ar": "ARを開始",
	"tooltip.enter-vr": "VRを開始",
	"tooltip.fullscreen": "全画面表示",
	"help.tab.desktop": "デスクトップ",
	"help.tab.touch": "タッチ",
	"help.section.orbit": "オービットモード",
	"help.section.fly": "フライモード",
	"help.section.walk": "ウォークモード",
	"help.section.modes": "モード切り替え",
	"help.action.orbit": "オービット",
	"help.action.pan": "パン",
	"help.action.zoom": "ズーム",
	"help.action.set-focus": "フォーカスを設定",
	"help.action.fly-to": "飛ぶ",
	"help.action.fly-to-point": "ポイントへ飛ぶ",
	"help.action.walk-to": "歩く",
	"help.action.look-around": "周りを見る",
	"help.action.move": "移動",
	"help.action.vertical": "垂直",
	"help.action.jump": "ジャンプ",
	"help.action.run-slow": "走る / 歩く",
	"help.action.focus-point": "フォーカスポイント",
	"help.action.frame-scene": "シーンにフィット",
	"help.action.reset-camera": "カメラをリセット",
	"help.action.orbit-mode": "オービットモード",
	"help.action.fly-mode": "フライモード",
	"help.action.toggle-walk": "ウォークを切り替え",
	"help.action.toggle-gaming": "ゲームコントロールを切り替え",
	"help.action.show-collision": "コリジョンを表示",
	"help.action.play-pause": "再生 / 一時停止",
	"help.action.toggle-help": "ヘルプを切り替え",
	"help.action.exit-cancel": "終了 / キャンセル",
	"help.key.left-click": "左クリック",
	"help.key.left-click-drag": "左クリック + ドラッグ",
	"help.key.right-click-drag": "右クリック + ドラッグ",
	"help.key.mouse-wheel": "マウスホイール",
	"help.key.mouse": "マウス",
	"help.key.double-click": "ダブルクリック",
	"help.key.double-tap": "ダブルタップ",
	"help.key.tap": "タップ",
	"help.key.touch-drag": "タッチ + ドラッグ",
	"help.key.one-finger-drag": "1本指でドラッグ",
	"help.key.two-finger-drag": "2本指でドラッグ",
	"help.key.pinch": "ピンチ",
	"help.key.pinch-two-finger": "ピンチ / 2本指でドラッグ",
	"help.key.joystick": "ジョイスティック",
	"help.key.shift-ctrl": "Shift / Ctrl",
	"help.key.space": "スペース",
	"help.key.esc": "Esc",
	"xr-modal.title": "WebGLが必要です",
	"xr-modal.message": "ARとVRはWebGPUレンダラーでは利用できません。OKを押すとWebGLでビューアーを再読み込みします。",
	"xr-modal.cancel": "キャンセル",
	"xr-modal.ok": "OK",
	"walk-hint.desktop": "クリックで歩行。WASDで自由に移動。",
	"walk-hint.touch-tap": "タップで歩行。ドラッグで視点移動。",
	"walk-hint.touch-gaming": "ジョイスティックで移動。ドラッグで視点移動。タップでジャンプ。"
};

var koJson = {
	"settings.performance-mode": "성능 모드",
	"settings.gaming-controls": "게임 컨트롤",
	"settings.show-annotations": "주석 표시",
	"settings.frame": "맞춤",
	"settings.reset": "재설정",
	"tooltip.play": "재생",
	"tooltip.pause": "일시 정지",
	"tooltip.orbit-camera": "오빗 카메라",
	"tooltip.fly-camera": "플라이 카메라",
	"tooltip.walk-mode": "워크 모드",
	"tooltip.reset-camera": "카메라 재설정",
	"tooltip.frame-scene": "씬에 맞춤",
	"tooltip.show-collision": "충돌 표시",
	"tooltip.settings": "설정",
	"tooltip.help": "도움말",
	"tooltip.enter-ar": "AR 시작",
	"tooltip.enter-vr": "VR 시작",
	"tooltip.fullscreen": "전체 화면",
	"help.tab.desktop": "데스크톱",
	"help.tab.touch": "터치",
	"help.section.orbit": "오빗 모드",
	"help.section.fly": "플라이 모드",
	"help.section.walk": "워크 모드",
	"help.section.modes": "모드 전환",
	"help.action.orbit": "오빗",
	"help.action.pan": "팬",
	"help.action.zoom": "줌",
	"help.action.set-focus": "포커스 설정",
	"help.action.fly-to": "비행",
	"help.action.fly-to-point": "지점으로 비행",
	"help.action.walk-to": "걷기",
	"help.action.look-around": "둘러보기",
	"help.action.move": "이동",
	"help.action.vertical": "수직",
	"help.action.jump": "점프",
	"help.action.run-slow": "달리기 / 천천히",
	"help.action.focus-point": "포커스 포인트",
	"help.action.frame-scene": "씬에 맞춤",
	"help.action.reset-camera": "카메라 재설정",
	"help.action.orbit-mode": "오빗 모드",
	"help.action.fly-mode": "플라이 모드",
	"help.action.toggle-walk": "워크 전환",
	"help.action.toggle-gaming": "게임 컨트롤 전환",
	"help.action.show-collision": "충돌 표시",
	"help.action.play-pause": "재생 / 일시 정지",
	"help.action.toggle-help": "도움말 전환",
	"help.action.exit-cancel": "나가기 / 취소",
	"help.key.left-click": "왼쪽 클릭",
	"help.key.left-click-drag": "왼쪽 클릭 + 드래그",
	"help.key.right-click-drag": "오른쪽 클릭 + 드래그",
	"help.key.mouse-wheel": "마우스 휠",
	"help.key.mouse": "마우스",
	"help.key.double-click": "더블 클릭",
	"help.key.double-tap": "더블 탭",
	"help.key.tap": "탭",
	"help.key.touch-drag": "터치 + 드래그",
	"help.key.one-finger-drag": "한 손가락 드래그",
	"help.key.two-finger-drag": "두 손가락 드래그",
	"help.key.pinch": "핀치",
	"help.key.pinch-two-finger": "핀치 / 두 손가락 드래그",
	"help.key.joystick": "조이스틱",
	"help.key.shift-ctrl": "Shift / Ctrl",
	"help.key.space": "스페이스",
	"help.key.esc": "Esc",
	"xr-modal.title": "WebGL 필요",
	"xr-modal.message": "AR과 VR은 WebGPU 렌더러에서 지원되지 않습니다. 확인을 누르면 WebGL로 뷰어를 다시 불러옵니다.",
	"xr-modal.cancel": "취소",
	"xr-modal.ok": "확인",
	"walk-hint.desktop": "클릭하여 걷기. WASD로 자유롭게 이동.",
	"walk-hint.touch-tap": "탭하여 걷기. 드래그하여 둘러보기.",
	"walk-hint.touch-gaming": "조이스틱으로 이동. 드래그하여 둘러보기. 탭하여 점프."
};

var ptBRJson = {
	"settings.performance-mode": "Modo de desempenho",
	"settings.gaming-controls": "Controles de jogo",
	"settings.show-annotations": "Mostrar anotações",
	"settings.frame": "Enquadrar",
	"settings.reset": "Redefinir",
	"tooltip.play": "Reproduzir",
	"tooltip.pause": "Pausar",
	"tooltip.orbit-camera": "Câmera orbital",
	"tooltip.fly-camera": "Câmera de voo",
	"tooltip.walk-mode": "Modo caminhar",
	"tooltip.reset-camera": "Redefinir câmera",
	"tooltip.frame-scene": "Enquadrar cena",
	"tooltip.show-collision": "Mostrar colisão",
	"tooltip.settings": "Configurações",
	"tooltip.help": "Ajuda",
	"tooltip.enter-ar": "Entrar em AR",
	"tooltip.enter-vr": "Entrar em VR",
	"tooltip.fullscreen": "Tela cheia",
	"help.tab.desktop": "Desktop",
	"help.tab.touch": "Toque",
	"help.section.orbit": "Modo orbital",
	"help.section.fly": "Modo voo",
	"help.section.walk": "Modo caminhar",
	"help.section.modes": "Troca de modo",
	"help.action.orbit": "Orbitar",
	"help.action.pan": "Deslocar",
	"help.action.zoom": "Zoom",
	"help.action.set-focus": "Definir foco",
	"help.action.fly-to": "Voar para",
	"help.action.fly-to-point": "Voar até o ponto",
	"help.action.walk-to": "Caminhar para",
	"help.action.look-around": "Olhar em volta",
	"help.action.move": "Mover",
	"help.action.vertical": "Vertical",
	"help.action.jump": "Pular",
	"help.action.run-slow": "Correr / Devagar",
	"help.action.focus-point": "Ponto focal",
	"help.action.frame-scene": "Enquadrar cena",
	"help.action.reset-camera": "Redefinir câmera",
	"help.action.orbit-mode": "Modo orbital",
	"help.action.fly-mode": "Modo voo",
	"help.action.toggle-walk": "Alternar caminhar",
	"help.action.toggle-gaming": "Alternar controles de jogo",
	"help.action.show-collision": "Mostrar colisão",
	"help.action.play-pause": "Reproduzir / Pausar",
	"help.action.toggle-help": "Alternar ajuda",
	"help.action.exit-cancel": "Sair / Cancelar",
	"help.key.left-click": "Clique esquerdo",
	"help.key.left-click-drag": "Clique esquerdo + arrastar",
	"help.key.right-click-drag": "Clique direito + arrastar",
	"help.key.mouse-wheel": "Roda do mouse",
	"help.key.mouse": "Mouse",
	"help.key.double-click": "Clique duplo",
	"help.key.double-tap": "Toque duplo",
	"help.key.tap": "Toque",
	"help.key.touch-drag": "Toque + arrastar",
	"help.key.one-finger-drag": "Arrastar com um dedo",
	"help.key.two-finger-drag": "Arrastar com dois dedos",
	"help.key.pinch": "Pinçar",
	"help.key.pinch-two-finger": "Pinçar / Arrastar com dois dedos",
	"help.key.joystick": "Joystick",
	"help.key.shift-ctrl": "Shift / Ctrl",
	"help.key.space": "Espaço",
	"help.key.esc": "Esc",
	"xr-modal.title": "WebGL necessário",
	"xr-modal.message": "AR e VR não são compatíveis com o renderizador WebGPU. Ao pressionar OK, o visualizador será recarregado com WebGL.",
	"xr-modal.cancel": "Cancelar",
	"xr-modal.ok": "OK",
	"walk-hint.desktop": "Clique para caminhar. WASD para se mover livremente.",
	"walk-hint.touch-tap": "Toque para caminhar. Arraste para olhar em volta.",
	"walk-hint.touch-gaming": "Use o joystick para se mover. Arraste para olhar. Toque para pular."
};

var ruJson = {
	"settings.performance-mode": "Режим производительности",
	"settings.gaming-controls": "Игровое управление",
	"settings.show-annotations": "Показать аннотации",
	"settings.frame": "Кадрировать",
	"settings.reset": "Сбросить",
	"tooltip.play": "Воспроизвести",
	"tooltip.pause": "Пауза",
	"tooltip.orbit-camera": "Орбитальная камера",
	"tooltip.fly-camera": "Полётная камера",
	"tooltip.walk-mode": "Режим ходьбы",
	"tooltip.reset-camera": "Сбросить камеру",
	"tooltip.frame-scene": "Кадрировать сцену",
	"tooltip.show-collision": "Показать коллизию",
	"tooltip.settings": "Настройки",
	"tooltip.help": "Справка",
	"tooltip.enter-ar": "Войти в AR",
	"tooltip.enter-vr": "Войти в VR",
	"tooltip.fullscreen": "Полный экран",
	"help.tab.desktop": "Десктоп",
	"help.tab.touch": "Сенсор",
	"help.section.orbit": "Орбитальный режим",
	"help.section.fly": "Режим полёта",
	"help.section.walk": "Режим ходьбы",
	"help.section.modes": "Смена режимов",
	"help.action.orbit": "Вращение",
	"help.action.pan": "Панорама",
	"help.action.zoom": "Масштаб",
	"help.action.set-focus": "Задать фокус",
	"help.action.fly-to": "Лететь к",
	"help.action.fly-to-point": "Лететь к точке",
	"help.action.walk-to": "Идти к",
	"help.action.look-around": "Осмотреться",
	"help.action.move": "Движение",
	"help.action.vertical": "Вертикально",
	"help.action.jump": "Прыжок",
	"help.action.run-slow": "Бег / Медленно",
	"help.action.focus-point": "Точка фокуса",
	"help.action.frame-scene": "Кадрировать сцену",
	"help.action.reset-camera": "Сбросить камеру",
	"help.action.orbit-mode": "Орбитальный режим",
	"help.action.fly-mode": "Режим полёта",
	"help.action.toggle-walk": "Переключить ходьбу",
	"help.action.toggle-gaming": "Переключить игровое управление",
	"help.action.show-collision": "Показать коллизию",
	"help.action.play-pause": "Воспроизведение / Пауза",
	"help.action.toggle-help": "Переключить справку",
	"help.action.exit-cancel": "Выход / Отмена",
	"help.key.left-click": "Левый клик",
	"help.key.left-click-drag": "Левый клик + перетаскивание",
	"help.key.right-click-drag": "Правый клик + перетаскивание",
	"help.key.mouse-wheel": "Колесо мыши",
	"help.key.mouse": "Мышь",
	"help.key.double-click": "Двойной клик",
	"help.key.double-tap": "Двойной тап",
	"help.key.tap": "Тап",
	"help.key.touch-drag": "Касание + перетаскивание",
	"help.key.one-finger-drag": "Перетаскивание одним пальцем",
	"help.key.two-finger-drag": "Перетаскивание двумя пальцами",
	"help.key.pinch": "Щипок",
	"help.key.pinch-two-finger": "Щипок / Перетаскивание двумя пальцами",
	"help.key.joystick": "Джойстик",
	"help.key.shift-ctrl": "Shift / Ctrl",
	"help.key.space": "Пробел",
	"help.key.esc": "Esc",
	"xr-modal.title": "Требуется WebGL",
	"xr-modal.message": "AR и VR не поддерживаются рендером WebGPU. Нажмите OK, чтобы перезагрузить просмотрщик с WebGL.",
	"xr-modal.cancel": "Отмена",
	"xr-modal.ok": "OK",
	"walk-hint.desktop": "Кликните для ходьбы. WASD для свободного движения.",
	"walk-hint.touch-tap": "Тапните для ходьбы. Перетаскивайте, чтобы осмотреться.",
	"walk-hint.touch-gaming": "Используйте джойстик для движения. Перетаскивайте, чтобы осмотреться. Тапните для прыжка."
};

var zhCNJson = {
	"settings.performance-mode": "性能模式",
	"settings.gaming-controls": "游戏控制",
	"settings.show-annotations": "显示注释",
	"settings.frame": "适应",
	"settings.reset": "重置",
	"tooltip.play": "播放",
	"tooltip.pause": "暂停",
	"tooltip.orbit-camera": "环绕相机",
	"tooltip.fly-camera": "飞行相机",
	"tooltip.walk-mode": "行走模式",
	"tooltip.reset-camera": "重置相机",
	"tooltip.frame-scene": "适应场景",
	"tooltip.show-collision": "显示碰撞",
	"tooltip.settings": "设置",
	"tooltip.help": "帮助",
	"tooltip.enter-ar": "进入 AR",
	"tooltip.enter-vr": "进入 VR",
	"tooltip.fullscreen": "全屏",
	"help.tab.desktop": "桌面",
	"help.tab.touch": "触屏",
	"help.section.orbit": "环绕模式",
	"help.section.fly": "飞行模式",
	"help.section.walk": "行走模式",
	"help.section.modes": "模式切换",
	"help.action.orbit": "环绕",
	"help.action.pan": "平移",
	"help.action.zoom": "缩放",
	"help.action.set-focus": "设置焦点",
	"help.action.fly-to": "飞至",
	"help.action.fly-to-point": "飞至该点",
	"help.action.walk-to": "走到",
	"help.action.look-around": "环顾",
	"help.action.move": "移动",
	"help.action.vertical": "垂直",
	"help.action.jump": "跳跃",
	"help.action.run-slow": "奔跑 / 慢走",
	"help.action.focus-point": "焦点",
	"help.action.frame-scene": "适应场景",
	"help.action.reset-camera": "重置相机",
	"help.action.orbit-mode": "环绕模式",
	"help.action.fly-mode": "飞行模式",
	"help.action.toggle-walk": "切换行走",
	"help.action.toggle-gaming": "切换游戏控制",
	"help.action.show-collision": "显示碰撞",
	"help.action.play-pause": "播放 / 暂停",
	"help.action.toggle-help": "切换帮助",
	"help.action.exit-cancel": "退出 / 取消",
	"help.key.left-click": "左键点击",
	"help.key.left-click-drag": "左键点击 + 拖动",
	"help.key.right-click-drag": "右键点击 + 拖动",
	"help.key.mouse-wheel": "鼠标滚轮",
	"help.key.mouse": "鼠标",
	"help.key.double-click": "双击",
	"help.key.double-tap": "双击",
	"help.key.tap": "点击",
	"help.key.touch-drag": "触摸 + 拖动",
	"help.key.one-finger-drag": "单指拖动",
	"help.key.two-finger-drag": "双指拖动",
	"help.key.pinch": "捏合",
	"help.key.pinch-two-finger": "捏合 / 双指拖动",
	"help.key.joystick": "摇杆",
	"help.key.shift-ctrl": "Shift / Ctrl",
	"help.key.space": "空格",
	"help.key.esc": "Esc",
	"xr-modal.title": "需要 WebGL",
	"xr-modal.message": "WebGPU 渲染器不支持 AR 和 VR。按下确定将以 WebGL 重新加载查看器。",
	"xr-modal.cancel": "取消",
	"xr-modal.ok": "确定",
	"walk-hint.desktop": "点击行走。WASD 自由移动。",
	"walk-hint.touch-tap": "点击行走。拖动环顾四周。",
	"walk-hint.touch-gaming": "使用摇杆移动。拖动环顾四周。点击跳跃。"
};

const en = enJson;
const dictionaries = {
    de: deJson,
    en,
    es: esJson,
    fr: frJson,
    ja: jaJson,
    ko: koJson,
    'pt-BR': ptBRJson,
    ru: ruJson,
    'zh-CN': zhCNJson
};
let current = en;
const detectLocale = (lang) => {
    const candidates = [
        lang,
        ...(navigator.languages ?? [navigator.language])
    ];
    const keys = Object.keys(dictionaries);
    for (const c of candidates) {
        if (!c)
            continue;
        const lc = c.toLowerCase();
        const base = lc.split('-')[0];
        // 1. exact tag match (case-insensitive: "DE" → "de", "pt-br" → "pt-BR")
        // 2. base-language match ("fr-CA" → "fr")
        // 3. any region variant sharing the base ("pt" → "pt-BR", "zh" → "zh-CN")
        const match = keys.find(k => k.toLowerCase() === lc) ??
            keys.find(k => k.toLowerCase() === base) ??
            keys.find(k => k.toLowerCase().split('-')[0] === base);
        if (match)
            return match;
    }
    return 'en';
};
// Look up a key in the active locale, falling back to English, then the key
// itself so missing translations are visible rather than blank.
const localize = (key) => current[key] ?? en[key] ?? key;
// Detect the preferred locale and replace the text of every `[data-i18n]`
// element with its translation. Call once after the DOM is parsed and before
// any code reads localized strings.
const initLocalization = (lang) => {
    const locale = detectLocale(lang);
    current = dictionaries[locale];
    document.documentElement.lang = locale;
    document.querySelectorAll('[data-i18n]').forEach((el) => {
        el.textContent = localize(el.dataset.i18n);
    });
};

const migrateV1 = (settings) => {
    if (settings.animTracks) {
        settings.animTracks?.forEach((track) => {
            // some early settings did not have frameRate set on anim tracks
            if (!track.frameRate) {
                const defaultFrameRate = 30;
                track.frameRate = defaultFrameRate;
                const times = track.keyframes.times;
                for (let i = 0; i < times.length; i++) {
                    times[i] *= defaultFrameRate;
                }
            }
            // smoothness property added in v1.4.0
            if (!track.hasOwnProperty('smoothness')) {
                track.smoothness = 0;
            }
        });
    }
    else {
        // some scenes were published without animTracks
        settings.animTracks = [];
    }
    return settings;
};
const migrateAnimTrackV2 = (animTrackV1, fov) => {
    return {
        name: animTrackV1.name,
        duration: animTrackV1.duration,
        frameRate: animTrackV1.frameRate,
        loopMode: animTrackV1.loopMode,
        interpolation: animTrackV1.interpolation,
        smoothness: animTrackV1.smoothness,
        keyframes: {
            times: animTrackV1.keyframes.times,
            values: {
                position: animTrackV1.keyframes.values.position,
                target: animTrackV1.keyframes.values.target,
                fov: new Array(animTrackV1.keyframes.times.length).fill(fov)
            }
        }
    };
};
const migrateV2 = (v1) => {
    return {
        version: 2,
        tonemapping: 'none',
        highPrecisionRendering: false,
        background: {
            color: v1.background.color || [0, 0, 0]
        },
        postEffectSettings: {
            sharpness: {
                enabled: false,
                amount: 0
            },
            bloom: {
                enabled: false,
                intensity: 1,
                blurLevel: 2
            },
            grading: {
                enabled: false,
                brightness: 0,
                contrast: 1,
                saturation: 1,
                tint: [1, 1, 1]
            },
            vignette: {
                enabled: false,
                intensity: 0.5,
                inner: 0.3,
                outer: 0.75,
                curvature: 1
            },
            fringing: {
                enabled: false,
                intensity: 0.5
            }
        },
        animTracks: v1.animTracks.map((animTrackV1) => {
            return migrateAnimTrackV2(animTrackV1, v1.camera.fov || 60);
        }),
        cameras: (v1.camera.position && v1.camera.target) ? [{
                initial: {
                    position: v1.camera.position,
                    target: v1.camera.target,
                    fov: v1.camera.fov || 75
                }
            }] : [],
        annotations: [],
        startMode: v1.camera.startAnim === 'animTrack' ? 'animTrack' : 'default'
    };
};
// migrate a JSON object to the latest settings schema (assumes valid input)
const importSettings = (settings) => {
    let result;
    const version = settings.version;
    if (version === undefined) {
        // v1 -> v2
        result = migrateV2(migrateV1(settings));
    }
    else if (version === 2) {
        // already v2
        result = settings;
    }
    else {
        throw new Error(`Unsupported experience settings version: ${version}`);
    }
    return result;
};

var version = "1.28.0";

class Tooltip {
    register;
    unregister;
    destroy;
    constructor(dom) {
        const { style } = dom;
        style.display = 'none';
        const targets = new Map();
        let timer = 0;
        this.register = (target, textString, direction = 'bottom') => {
            const activate = () => {
                const rect = target.getBoundingClientRect();
                const midx = Math.floor((rect.left + rect.right) * 0.5);
                const midy = Math.floor((rect.top + rect.bottom) * 0.5);
                switch (direction) {
                    case 'left':
                        style.left = `${rect.left}px`;
                        style.top = `${midy}px`;
                        style.transform = 'translate(calc(-100% - 10px), -50%)';
                        break;
                    case 'right':
                        style.left = `${rect.right}px`;
                        style.top = `${midy}px`;
                        style.transform = 'translate(10px, -50%)';
                        break;
                    case 'top':
                        style.left = `${midx}px`;
                        style.top = `${rect.top}px`;
                        style.transform = 'translate(-50%, calc(-100% - 10px))';
                        break;
                    case 'bottom':
                        style.left = `${midx}px`;
                        style.top = `${rect.bottom}px`;
                        style.transform = 'translate(-50%, 10px)';
                        break;
                }
                dom.textContent = textString;
                style.display = 'inline';
            };
            const startTimer = (fn) => {
                timer = window.setTimeout(() => {
                    fn();
                    timer = -1;
                }, 250);
            };
            const cancelTimer = () => {
                if (timer >= 0) {
                    clearTimeout(timer);
                    timer = -1;
                }
            };
            const enter = () => {
                cancelTimer();
                if (style.display === 'inline') {
                    activate();
                }
                else {
                    startTimer(() => activate());
                }
            };
            const leave = () => {
                cancelTimer();
                if (style.display === 'inline') {
                    startTimer(() => {
                        style.display = 'none';
                    });
                }
            };
            target.addEventListener('pointerenter', enter);
            target.addEventListener('pointerleave', leave);
            targets.set(target, { enter, leave });
        };
        this.unregister = (target) => {
            const value = targets.get(target);
            if (value) {
                target.removeEventListener('pointerenter', value.enter);
                target.removeEventListener('pointerleave', value.leave);
                targets.delete(target);
            }
        };
        this.destroy = () => {
            for (const target of targets.keys()) {
                this.unregister(target);
            }
        };
    }
}

// Initialize the touch joystick for fly mode camera control
const initJoystick = (dom, events, state) => {
    // Joystick dimensions (matches SCSS: base height=100, stick size=40)
    const joystickHeight = 100;
    const stickSize = 40;
    const stickCenterY = (joystickHeight - stickSize) / 2; // 30px - top position when centered
    const stickCenterX = (joystickHeight - stickSize) / 2; // 30px - left position when centered (for 2D mode)
    const maxStickTravel = stickCenterY; // can travel 30px up or down from center
    // Fixed joystick position (bottom-left corner with safe area)
    const joystickFixedX = 70;
    const joystickFixedY = () => window.innerHeight - 140;
    // Joystick touch state
    let joystickPointerId = null;
    let joystickValueX = 0; // -1 to 1, negative = left, positive = right
    let joystickValueY = 0; // -1 to 1, negative = forward, positive = backward
    // Joystick mode: '1d' for vertical only, '2d' for full directional
    let joystickMode = '2d';
    // Double-tap detection for mode toggle
    let lastTapTime = 0;
    // Update joystick visibility based on camera mode and input mode
    const updateJoystickVisibility = () => {
        if ((state.cameraMode === 'fly' || state.cameraMode === 'walk') && state.inputMode === 'touch' && state.gamingControls) {
            dom.joystickBase.classList.remove('hidden');
            dom.joystickBase.classList.toggle('mode-2d', joystickMode === '2d');
            dom.joystickBase.style.left = `${joystickFixedX}px`;
            dom.joystickBase.style.top = `${joystickFixedY()}px`;
            // Center the stick
            dom.joystick.style.top = `${stickCenterY}px`;
            if (joystickMode === '2d') {
                dom.joystick.style.left = `${stickCenterX}px`;
            }
            else {
                dom.joystick.style.left = '8px'; // Reset to 1D centered position
            }
        }
        else {
            dom.joystickBase.classList.add('hidden');
        }
    };
    events.on('cameraMode:changed', updateJoystickVisibility);
    events.on('inputMode:changed', updateJoystickVisibility);
    events.on('gamingControls:changed', updateJoystickVisibility);
    window.addEventListener('resize', updateJoystickVisibility);
    // Handle joystick touch input directly on the joystick element
    const updateJoystickStick = (clientX, clientY) => {
        const baseY = joystickFixedY();
        // Calculate Y offset from joystick center (positive = down/backward)
        const offsetY = clientY - baseY;
        // Clamp to max travel and normalize to -1 to 1
        const clampedOffsetY = Math.max(-maxStickTravel, Math.min(maxStickTravel, offsetY));
        joystickValueY = clampedOffsetY / maxStickTravel;
        // Update stick visual Y position
        dom.joystick.style.top = `${stickCenterY + clampedOffsetY}px`;
        // Handle X axis in 2D mode
        if (joystickMode === '2d') {
            const baseX = joystickFixedX;
            const offsetX = clientX - baseX;
            const clampedOffsetX = Math.max(-maxStickTravel, Math.min(maxStickTravel, offsetX));
            joystickValueX = clampedOffsetX / maxStickTravel;
            // Update stick visual X position
            dom.joystick.style.left = `${stickCenterX + clampedOffsetX}px`;
        }
        else {
            joystickValueX = 0;
        }
        // Fire input event for the input controller
        events.fire('joystickInput', { x: joystickValueX, y: joystickValueY });
    };
    dom.joystickBase.addEventListener('pointerdown', (event) => {
        // Double-tap detection for mode toggle
        const now = Date.now();
        if (now - lastTapTime < 300) {
            joystickMode = joystickMode === '1d' ? '2d' : '1d';
            updateJoystickVisibility();
            lastTapTime = 0;
        }
        else {
            lastTapTime = now;
        }
        if (joystickPointerId !== null)
            return; // Already tracking a touch
        joystickPointerId = event.pointerId;
        dom.joystickBase.setPointerCapture(event.pointerId);
        updateJoystickStick(event.clientX, event.clientY);
        event.preventDefault();
        event.stopPropagation();
    });
    dom.joystickBase.addEventListener('pointermove', (event) => {
        if (event.pointerId !== joystickPointerId)
            return;
        updateJoystickStick(event.clientX, event.clientY);
        event.preventDefault();
    });
    const endJoystickTouch = (event) => {
        if (event.pointerId !== joystickPointerId)
            return;
        joystickPointerId = null;
        joystickValueX = 0;
        joystickValueY = 0;
        // Reset stick to center
        dom.joystick.style.top = `${stickCenterY}px`;
        if (joystickMode === '2d') {
            dom.joystick.style.left = `${stickCenterX}px`;
        }
        // Fire input event with zero values
        events.fire('joystickInput', { x: 0, y: 0 });
        dom.joystickBase.releasePointerCapture(event.pointerId);
    };
    dom.joystickBase.addEventListener('pointerup', endJoystickTouch);
    dom.joystickBase.addEventListener('pointercancel', endJoystickTouch);
};
// Initialize the annotation navigator for stepping between annotations
const initAnnotationNav = (dom, events, state, annotations) => {
    // Only show navigator when there are at least 2 annotations
    if (annotations.length < 2)
        return;
    let currentIndex = 0;
    const updateDisplay = () => {
        dom.annotationNavTitle.textContent = annotations[currentIndex].title || '';
    };
    const updateMode = () => {
        if (!state.loaded)
            return;
        if (!state.showAnnotations) {
            dom.annotationNav.classList.add('hidden');
            return;
        }
        dom.annotationNav.classList.remove('desktop', 'touch', 'hidden');
        dom.annotationNav.classList.add(state.inputMode);
    };
    const updateFade = () => {
        if (!state.loaded)
            return;
        dom.annotationNav.classList.toggle('faded-in', !state.controlsHidden);
        dom.annotationNav.classList.toggle('faded-out', state.controlsHidden);
    };
    const goTo = (index) => {
        currentIndex = index;
        updateDisplay();
        events.fire('annotation.navigate', annotations[currentIndex]);
    };
    // Prev / Next
    dom.annotationPrev.addEventListener('click', (e) => {
        e.stopPropagation();
        goTo((currentIndex - 1 + annotations.length) % annotations.length);
    });
    dom.annotationNext.addEventListener('click', (e) => {
        e.stopPropagation();
        goTo((currentIndex + 1) % annotations.length);
    });
    // Sync when an annotation is activated externally (e.g. hotspot click)
    events.on('annotation.activate', (annotation) => {
        const idx = annotations.indexOf(annotation);
        if (idx !== -1) {
            currentIndex = idx;
            updateDisplay();
        }
    });
    // React to state changes
    events.on('loaded:changed', () => {
        updateMode();
        updateFade();
    });
    events.on('inputMode:changed', updateMode);
    events.on('controlsHidden:changed', updateFade);
    events.on('showAnnotations:changed', () => {
        updateMode();
        updateFade();
    });
    // Initial state
    updateDisplay();
};
// update the poster image to start blurry and then resolve to sharp during loading
const initPoster = (events) => {
    const poster = document.getElementById('poster');
    events.on('loaded:changed', () => {
        poster.style.display = 'none';
        document.documentElement.style.setProperty('--canvas-opacity', '1');
    });
    const blur = (progress) => {
        poster.style.filter = `blur(${Math.floor((100 - progress) * 0.4)}px)`;
    };
    events.on('progress:changed', blur);
};
const initUI = (global) => {
    const { config, events, state } = global;
    // Acquire Elements
    const docRoot = document.documentElement;
    const dom = [
        'ui',
        'controlsWrap',
        'arMode', 'vrMode',
        'enterFullscreen', 'exitFullscreen',
        'info', 'infoPanel', 'desktopTab', 'touchTab', 'desktopInfoPanel', 'touchInfoPanel',
        'timelineContainer', 'handle', 'time',
        'buttonContainer',
        'play', 'pause',
        'settings', 'settingsPanel',
        'annotationsRow', 'annotationsOption', 'annotationsCheck',
        'orbitCamera', 'flyCamera', 'fpsCamera',
        'performanceModeRow', 'performanceModeCheck', 'performanceModeOption',
        'gamingControlsDivider', 'gamingControlsRow', 'gamingControlsCheck', 'gamingControlsOption',
        'desktopFlyClickToFly', 'desktopFlyGamingControls', 'desktopClickToWalk', 'desktopGamingControls',
        'touchFlyClickToWalk', 'touchFlyGamingControls',
        'touchClickToWalk', 'touchGamingControls',
        'walkHint',
        'reset', 'frame',
        'loadingText', 'loadingBar',
        'joystickBase', 'joystick',
        'showCollision', 'desktopShowCollisionHelp',
        'tooltip',
        'annotationNav', 'annotationPrev', 'annotationNext', 'annotationInfo', 'annotationNavTitle',
        'viewerBranding', 'viewerTitle', 'appVersionLabel',
        'xrModal', 'xrModalOk', 'xrModalCancel'
    ].reduce((acc, id) => {
        acc[id] = document.getElementById(id);
        return acc;
    }, {});
    // populate the info-panel title with the app version
    dom.appVersionLabel.textContent = version;
    // Remove focus from buttons after click so keyboard input isn't captured by the UI
    dom.ui.addEventListener('click', () => {
        document.activeElement?.blur();
    });
    // Forward wheel events from UI overlays to the canvas so the camera zooms
    // instead of the page scrolling (e.g. annotation nav, tooltips, hotspots).
    // The non-standard wheelDelta{X,Y} properties aren't part of WheelEventInit,
    // so they get dropped by `new WheelEvent(type, init)`. We re-attach them so
    // the trackpad-vs-mouse classifier in input-controller.ts behaves the same
    // whether the event originated on the canvas or was forwarded from the UI.
    const canvas = global.app.graphicsDevice.canvas;
    dom.ui.addEventListener('wheel', (event) => {
        event.preventDefault();
        const forwarded = new WheelEvent(event.type, event);
        const src = event;
        for (const key of ['wheelDelta', 'wheelDeltaX', 'wheelDeltaY']) {
            if (typeof src[key] === 'number') {
                Object.defineProperty(forwarded, key, { value: src[key], configurable: true });
            }
        }
        canvas.dispatchEvent(forwarded);
    }, { passive: false });
    // Handle loading progress updates
    events.on('progress:changed', (progress) => {
        dom.loadingText.textContent = `${progress}%`;
        if (progress < 100) {
            dom.loadingBar.style.backgroundImage = `linear-gradient(90deg, #F60 0%, #F60 ${progress}%, white ${progress}%, white 100%)`;
        }
        else {
            dom.loadingBar.style.backgroundImage = 'linear-gradient(90deg, #F60 0%, #F60 100%)';
            // ★ 兜底：progress 到 100% 后 800ms 若 loadingWrap 仍未隐藏（firstFrame 未触发），
            //   强制隐藏加载条，避免一直卡在 100% 遮挡已渲染好的模型。
            setTimeout(() => {
                const el = document.getElementById('loadingWrap');
                if (el && !el.classList.contains('hidden')) {
                    el.classList.add('hidden');
                }
            }, 800);
        }
    });
    // Hide loading bar once loaded
    events.on('loaded:changed', () => {
        document.getElementById('loadingWrap').classList.add('hidden');
    });
    // Fullscreen support
    const hasFullscreenAPI = docRoot.requestFullscreen && document.exitFullscreen;
    const requestFullscreen = () => {
        if (hasFullscreenAPI) {
            docRoot.requestFullscreen();
        }
        else {
            window.parent.postMessage('requestFullscreen', '*');
            state.isFullscreen = true;
        }
    };
    const exitFullscreen = () => {
        if (hasFullscreenAPI) {
            if (document.fullscreenElement) {
                document.exitFullscreen().catch(() => { });
            }
        }
        else {
            window.parent.postMessage('exitFullscreen', '*');
            state.isFullscreen = false;
        }
    };
    if (hasFullscreenAPI) {
        document.addEventListener('fullscreenchange', () => {
            state.isFullscreen = !!document.fullscreenElement;
        });
    }
    dom.enterFullscreen.addEventListener('click', requestFullscreen);
    dom.exitFullscreen.addEventListener('click', exitFullscreen);
    // toggle fullscreen when user switches between landscape portrait
    // orientation
    screen?.orientation?.addEventListener('change', (event) => {
        if (['landscape-primary', 'landscape-secondary'].includes(screen.orientation.type)) {
            requestFullscreen();
        }
        else {
            exitFullscreen();
        }
    });
    // update UI when fullscreen state changes
    events.on('isFullscreen:changed', (value) => {
        dom.enterFullscreen.classList[value ? 'add' : 'remove']('hidden');
        dom.exitFullscreen.classList[value ? 'remove' : 'add']('hidden');
    });
    // Performance mode toggle
    dom.performanceModeRow.addEventListener('click', () => {
        state.performanceMode = !state.performanceMode;
    });
    const updatePerformanceMode = () => {
        dom.performanceModeCheck.classList.toggle('active', state.performanceMode);
    };
    events.on('performanceMode:changed', updatePerformanceMode);
    updatePerformanceMode();
    // Gaming mode toggle (settings row visible on mobile only)
    dom.gamingControlsRow.addEventListener('click', () => {
        state.gamingControls = !state.gamingControls;
    });
    const updateGamingSettingsVisibility = () => {
        const isDesktop = state.inputMode === 'desktop';
        dom.gamingControlsDivider.classList.toggle('hidden', isDesktop);
        dom.gamingControlsRow.classList.toggle('hidden', isDesktop);
    };
    events.on('inputMode:changed', updateGamingSettingsVisibility);
    updateGamingSettingsVisibility();
    const updateGamingControls = () => {
        dom.gamingControlsCheck.classList.toggle('active', state.gamingControls);
        dom.desktopFlyClickToFly.classList.toggle('hidden', state.gamingControls);
        dom.desktopFlyGamingControls.classList.toggle('hidden', !state.gamingControls);
        dom.desktopClickToWalk.classList.toggle('hidden', state.gamingControls);
        dom.desktopGamingControls.classList.toggle('hidden', !state.gamingControls);
        dom.touchFlyClickToWalk.classList.toggle('hidden', state.gamingControls);
        dom.touchFlyGamingControls.classList.toggle('hidden', !state.gamingControls);
        dom.touchClickToWalk.classList.toggle('hidden', state.gamingControls);
        dom.touchGamingControls.classList.toggle('hidden', !state.gamingControls);
    };
    events.on('gamingControls:changed', updateGamingControls);
    events.on('inputMode:changed', updateGamingControls);
    updateGamingControls();
    // Annotation visibility toggle
    const updateAnnotationsVisibility = () => {
        dom.annotationsRow.classList.toggle('hidden', global.settings.annotations.length === 0);
        dom.annotationsCheck.classList.toggle('active', state.showAnnotations);
        global.app.renderNextFrame = true;
    };
    dom.annotationsRow.addEventListener('click', () => {
        state.showAnnotations = !state.showAnnotations;
    });
    events.on('showAnnotations:changed', updateAnnotationsVisibility);
    updateAnnotationsVisibility();
    // persist user preferences on change (never at startup, so defaults are not written into storage)
    events.on('performanceMode:changed', (value) => localStorage.setItem('performanceMode', String(value)));
    events.on('gamingControls:changed', (value) => localStorage.setItem('gamingControls', String(value)));
    events.on('showAnnotations:changed', (value) => localStorage.setItem('showAnnotations', String(value)));
    // AR/VR
    const arChanged = () => dom.arMode.classList[state.hasAR ? 'remove' : 'add']('hidden');
    const vrChanged = () => dom.vrMode.classList[state.hasVR ? 'remove' : 'add']('hidden');
    // When a session can't start on the current (WebGPU) device but would work on
    // WebGL, prompt the user to reload the viewer with the WebGL renderer before
    // starting AR/VR. Use replace() so the renderer-switch reload doesn't add a
    // back-button entry — important because the viewer often runs inside an
    // iframe (e.g. superspl.at /scene).
    const reloadWithWebgl = () => {
        const reloadUrl = new URL(location.href);
        reloadUrl.searchParams.set('webgl', '');
        location.replace(reloadUrl.toString());
    };
    const showXrModal = () => dom.xrModal.classList.remove('hidden');
    const hideXrModal = () => dom.xrModal.classList.add('hidden');
    dom.xrModalOk.addEventListener('click', reloadWithWebgl);
    dom.xrModalCancel.addEventListener('click', hideXrModal);
    dom.xrModal.addEventListener('pointerdown', hideXrModal);
    const handleXrClick = (type) => {
        // Availability is backend-aware: when the session can start on the current
        // device (WebGPU included), start it directly. Otherwise the button is only
        // visible because the session would work on WebGL, so offer the reload.
        if (global.app.xr.isAvailable(type === 'AR' ? 'immersive-ar' : 'immersive-vr')) {
            events.fire(type === 'AR' ? 'startAR' : 'startVR');
        }
        else {
            showXrModal();
        }
    };
    dom.arMode.addEventListener('click', () => handleXrClick('AR'));
    dom.vrMode.addEventListener('click', () => handleXrClick('VR'));
    events.on('hasAR:changed', arChanged);
    events.on('hasVR:changed', vrChanged);
    arChanged();
    vrChanged();
    // Info panel
    const updateInfoTab = (tab) => {
        if (tab === 'desktop') {
            dom.desktopTab.classList.add('active');
            dom.touchTab.classList.remove('active');
            dom.desktopInfoPanel.classList.remove('hidden');
            dom.touchInfoPanel.classList.add('hidden');
        }
        else {
            dom.desktopTab.classList.remove('active');
            dom.touchTab.classList.add('active');
            dom.desktopInfoPanel.classList.add('hidden');
            dom.touchInfoPanel.classList.remove('hidden');
        }
    };
    dom.desktopTab.addEventListener('click', () => {
        updateInfoTab('desktop');
    });
    dom.touchTab.addEventListener('click', () => {
        updateInfoTab('touch');
    });
    const toggleHelp = () => {
        updateInfoTab(state.inputMode);
        dom.infoPanel.classList.toggle('hidden');
    };
    dom.info.addEventListener('click', toggleHelp);
    dom.infoPanel.addEventListener('pointerdown', () => {
        dom.infoPanel.classList.add('hidden');
    });
    events.on('inputEvent', (event) => {
        if (event === 'toggleHelp') {
            toggleHelp();
        }
        else if (event === 'cancel') {
            // close info panel on cancel
            dom.infoPanel.classList.add('hidden');
            dom.settingsPanel.classList.add('hidden');
            // close fullscreen on cancel
            if (state.isFullscreen) {
                exitFullscreen();
            }
        }
        else if (event === 'interrupt') {
            dom.settingsPanel.classList.add('hidden');
        }
    });
    // fade ui controls after 5 seconds of inactivity
    events.on('controlsHidden:changed', (value) => {
        dom.controlsWrap.classList.toggle('faded-out', value);
        dom.controlsWrap.classList.toggle('faded-in', !value);
    });
    // show the ui and start a timer to hide it again
    let uiTimeout = null;
    let annotationVisible = false;
    const isPointerCapturedMode = () => (state.inputMode === 'desktop' &&
        state.gamingControls &&
        (state.cameraMode === 'walk' || state.cameraMode === 'fly'));
    const hideUI = () => {
        if (uiTimeout) {
            clearTimeout(uiTimeout);
            uiTimeout = null;
        }
        dom.infoPanel.classList.add('hidden');
        dom.settingsPanel.classList.add('hidden');
        dom.walkHint.classList.add('hidden');
        state.controlsHidden = true;
    };
    const showUI = () => {
        if (isPointerCapturedMode()) {
            hideUI();
            return;
        }
        if (uiTimeout) {
            clearTimeout(uiTimeout);
        }
        state.controlsHidden = false;
        uiTimeout = setTimeout(() => {
            uiTimeout = null;
            if (!annotationVisible) {
                state.controlsHidden = true;
            }
        }, 4000);
    };
    // Show controls once loaded
    events.on('loaded:changed', () => {
        dom.controlsWrap.classList.remove('hidden');
        showUI();
    });
    events.on('inputEvent', showUI);
    const updateCapturedUI = () => {
        if (isPointerCapturedMode()) {
            hideUI();
        }
        else {
            showUI();
        }
    };
    events.on('cameraMode:changed', updateCapturedUI);
    events.on('inputMode:changed', updateCapturedUI);
    events.on('gamingControls:changed', updateCapturedUI);
    // keep UI visible while an annotation tooltip is shown
    events.on('annotation.activate', () => {
        annotationVisible = true;
        showUI();
    });
    events.on('annotation.deactivate', () => {
        annotationVisible = false;
        showUI();
    });
    // Animation controls
    events.on('hasAnimation:changed', (value, prev) => {
        // Start and Stop animation
        dom.play.addEventListener('click', () => {
            state.cameraMode = 'anim';
            state.animationPaused = false;
        });
        dom.pause.addEventListener('click', () => {
            state.cameraMode = 'anim';
            state.animationPaused = true;
        });
        const updatePlayPause = () => {
            if (state.cameraMode !== 'anim' || state.animationPaused) {
                dom.play.classList.remove('hidden');
                dom.pause.classList.add('hidden');
            }
            else {
                dom.play.classList.add('hidden');
                dom.pause.classList.remove('hidden');
            }
            if (state.cameraMode === 'anim') {
                dom.timelineContainer.classList.remove('hidden');
            }
            else {
                dom.timelineContainer.classList.add('hidden');
            }
        };
        // Update UI on animation changes
        events.on('cameraMode:changed', updatePlayPause);
        events.on('animationPaused:changed', updatePlayPause);
        const updateSlider = () => {
            dom.handle.style.left = `${state.animationTime / state.animationDuration * 100}%`;
            dom.time.style.left = `${state.animationTime / state.animationDuration * 100}%`;
            dom.time.innerText = `${state.animationTime.toFixed(1)}s`;
        };
        events.on('animationTime:changed', updateSlider);
        events.on('animationLength:changed', updateSlider);
        const handleScrub = (event) => {
            const rect = dom.timelineContainer.getBoundingClientRect();
            const t = Math.max(0, Math.min(rect.width - 1, event.clientX - rect.left)) / rect.width;
            events.fire('scrubAnim', state.animationDuration * t);
            showUI();
        };
        let paused = false;
        let captured = false;
        dom.timelineContainer.addEventListener('pointerdown', (event) => {
            if (!captured) {
                handleScrub(event);
                dom.timelineContainer.setPointerCapture(event.pointerId);
                dom.time.classList.remove('hidden');
                paused = state.animationPaused;
                state.animationPaused = true;
                captured = true;
            }
        });
        dom.timelineContainer.addEventListener('pointermove', (event) => {
            if (captured) {
                handleScrub(event);
            }
        });
        dom.timelineContainer.addEventListener('pointerup', (event) => {
            if (captured) {
                dom.timelineContainer.releasePointerCapture(event.pointerId);
                dom.time.classList.add('hidden');
                state.animationPaused = paused;
                captured = false;
            }
        });
    });
    // Camera mode UI
    const updateCameraModeUI = () => {
        dom.orbitCamera.classList.toggle('active', state.cameraMode === 'orbit');
        dom.flyCamera.classList.toggle('active', state.cameraMode === 'fly');
        dom.fpsCamera.classList.toggle('active', state.cameraMode === 'walk');
    };
    events.on('cameraMode:changed', updateCameraModeUI);
    // Walk mode hint banner (shown once per session on first FPS entry)
    let walkHintShown = false;
    const getWalkHintText = () => {
        if (state.inputMode === 'desktop') {
            return localize('walk-hint.desktop');
        }
        return localize(state.gamingControls ? 'walk-hint.touch-gaming' : 'walk-hint.touch-tap');
    };
    events.on('cameraMode:changed', (value) => {
        if (value === 'walk' && !walkHintShown && !isPointerCapturedMode()) {
            walkHintShown = true;
            dom.walkHint.textContent = getWalkHintText();
            dom.walkHint.classList.remove('hidden');
        }
        else if (value !== 'walk') {
            dom.walkHint.classList.add('hidden');
        }
    });
    const dismissWalkHint = () => dom.walkHint.classList.add('hidden');
    dom.walkHint.addEventListener('click', dismissWalkHint);
    events.on('inputEvent', (type) => {
        if (type === 'interrupt')
            dismissWalkHint();
    });
    // show/hide the FPS button based on whether walk mode is offered
    // (collision data exists AND scene is large enough to walk around in)
    events.on('walkAllowed:changed', (value) => {
        dom.fpsCamera.classList.toggle('hidden', !value);
        // adjust fly button shape: middle when FPS is visible, right when hidden
        dom.flyCamera.classList.toggle('middle', value);
        dom.flyCamera.classList.toggle('right', !value);
    });
    // Collision overlay toggle + matching help-panel row (only visible when overlay is available)
    events.on('hasCollisionOverlay:changed', (value) => {
        dom.showCollision.classList.toggle('hidden', !value);
        dom.desktopShowCollisionHelp.classList.toggle('hidden', !value);
    });
    dom.showCollision.addEventListener('click', () => {
        state.collisionOverlayEnabled = !state.collisionOverlayEnabled;
    });
    events.on('collisionOverlayEnabled:changed', (value) => {
        dom.showCollision.classList.toggle('active', value);
    });
    dom.settings.addEventListener('click', () => {
        dom.settingsPanel.classList.toggle('hidden');
    });
    dom.orbitCamera.addEventListener('click', () => {
        state.cameraMode = 'orbit';
    });
    dom.flyCamera.addEventListener('click', () => {
        state.cameraMode = 'fly';
    });
    dom.fpsCamera.addEventListener('click', () => {
        events.fire('inputEvent', 'toggleWalk');
    });
    dom.reset.addEventListener('click', (event) => {
        events.fire('inputEvent', 'reset', event);
    });
    dom.frame.addEventListener('click', (event) => {
        events.fire('inputEvent', 'frame', event);
    });
    // Initialize touch joystick for fly mode
    initJoystick(dom, events, state);
    // Initialize annotation navigator
    initAnnotationNav(dom, events, state, global.settings.annotations);
    // Hide all UI (poster, loading bar, controls)
    if (config.noui) {
        dom.ui.classList.add('hidden');
    }
    // tooltips
    const tooltip = new Tooltip(dom.tooltip);
    tooltip.register(dom.play, localize('tooltip.play'), 'top');
    tooltip.register(dom.pause, localize('tooltip.pause'), 'top');
    tooltip.register(dom.orbitCamera, localize('tooltip.orbit-camera'), 'top');
    tooltip.register(dom.flyCamera, localize('tooltip.fly-camera'), 'top');
    tooltip.register(dom.fpsCamera, localize('tooltip.walk-mode'), 'top');
    tooltip.register(dom.reset, localize('tooltip.reset-camera'), 'bottom');
    tooltip.register(dom.frame, localize('tooltip.frame-scene'), 'bottom');
    tooltip.register(dom.showCollision, localize('tooltip.show-collision'), 'top');
    tooltip.register(dom.settings, localize('tooltip.settings'), 'top');
    tooltip.register(dom.info, localize('tooltip.help'), 'top');
    tooltip.register(dom.arMode, localize('tooltip.enter-ar'), 'top');
    tooltip.register(dom.vrMode, localize('tooltip.enter-vr'), 'top');
    tooltip.register(dom.enterFullscreen, localize('tooltip.fullscreen'), 'top');
    tooltip.register(dom.exitFullscreen, localize('tooltip.fullscreen'), 'top');
    const isThirdPartyEmbedded = () => {
        try {
            return window.location.hostname !== window.parent.location.hostname;
        }
        catch (e) {
            // cross-origin iframe — parent location is inaccessible
            return true;
        }
    };
    if (window.parent !== window && isThirdPartyEmbedded()) {
        const viewUrl = new URL(window.location.href);
        if (viewUrl.pathname === '/s') {
            viewUrl.pathname = '/view';
        }
        dom.viewerBranding.href = viewUrl.toString();
        dom.viewerBranding.classList.remove('hidden');
        dom.viewerTitle.href = viewUrl.toString();
    }
};

