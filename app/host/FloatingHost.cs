// （土豆姐版）提示词翻译器 v5.1 · 苹果原生级零毛刺透明抗锯齿四窗宿主架构：
// 彻底移除 1-bit 硬剪裁 CreateRoundRectRgn（消除四角锯齿毛刺），全面改用：
// Win11 DWM 透明扩展帧（DwmExtendFrameIntoClientArea(-1) + DWMWA_BORDER_COLOR=NONE）
// + WebView2 原生全透明画布（DefaultBackgroundColor = Color.Transparent）
// + Chromium GPU 亚像素级抗锯齿 28px 苹果大圆角与多层次真实悬浮投影！
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace PromptMythmakerHost
{
    internal static class Win32Helper
    {
        public const int WM_HOTKEY = 0x0312;
        public const int WM_NCLBUTTONDOWN = 0x00A1;
        public const int WM_DPICHANGED = 0x02E0;
        public const int HTCAPTION = 2;
        public const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
        public const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        public const int DWMWA_BORDER_COLOR = 34;
        public const int DWMWCP_DONOTROUND = 1;
        public const int DWMWCP_ROUND = 2;
        public const uint DWMWA_COLOR_NONE = 0xFFFFFFFE;

        [StructLayout(LayoutKind.Sequential)]
        public struct MARGINS
        {
            public int leftWidth;
            public int rightWidth;
            public int topHeight;
            public int bottomHeight;
        }

        [DllImport("user32.dll")]
        public static extern bool ReleaseCapture();

        [DllImport("user32.dll")]
        public static extern IntPtr SendMessage(IntPtr hWnd, int msg, int wParam, int lParam);

        [DllImport("user32.dll")]
        public static extern bool PostMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern short GetAsyncKeyState(int vKey);

        [DllImport("user32.dll")]
        public static extern bool GetCursorPos(out Point lpPoint);

        [DllImport("user32.dll")]
        public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        public const int VK_LBUTTON = 0x01;
        public const uint SWP_NOZORDER = 0x0004;
        public const uint SWP_NOACTIVATE = 0x0010;

        /// <summary>
        /// 安全窗口拖拽：严格校验左键仍处于按下态 + 真实光标屏幕坐标 + 非阻塞 PostMessage，
        /// 彻底杜绝异步回调到达时用户已松手导致的 Win32 SC_MOVE 模态循环与全局鼠标捕获锁死！
        /// </summary>
        public static void BeginSafeDrag(Form f)
        {
            if (f == null || f.IsDisposed || !f.IsHandleCreated || !f.Visible) return;
            try
            {
                if ((GetAsyncKeyState(VK_LBUTTON) & 0x8000) == 0)
                {
                    ReleaseCapture();
                    return;
                }
                Point pt;
                if (!GetCursorPos(out pt)) return;
                IntPtr lParam = (IntPtr)(((pt.Y & 0xFFFF) << 16) | (pt.X & 0xFFFF));
                ReleaseCapture();
                PostMessage(f.Handle, WM_NCLBUTTONDOWN, (IntPtr)HTCAPTION, lParam);
            }
            catch { }
        }

        public static void SafeBeginInvoke(Control c, Action action)
        {
            if (c == null || action == null || c.IsDisposed || !c.IsHandleCreated) return;
            try { c.BeginInvoke((MethodInvoker)(() => { if (!c.IsDisposed) action(); })); } catch { }
        }

        public static void ScheduleSuspendWebView(WebView2 wv, Form owner, int delayMs)
        {
            if (wv == null || owner == null) return;
            Task.Delay(delayMs).ContinueWith(_ =>
            {
                SafeBeginInvoke(owner, async () =>
                {
                    try
                    {
                        if (!owner.IsDisposed && !owner.Visible && wv != null && !wv.IsDisposed && wv.CoreWebView2 != null)
                        {
                            await wv.CoreWebView2.TrySuspendAsync();
                        }
                    }
                    catch { }
                });
            });
        }

        [DllImport("dwmapi.dll")]
        public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        [DllImport("dwmapi.dll")]
        public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref uint attrValue, int attrSize);

        [DllImport("dwmapi.dll")]
        public static extern int DwmExtendFrameIntoClientArea(IntPtr hWnd, ref MARGINS pMarInset);

        [DllImport("dwmapi.dll")]
        public static extern int DwmIsCompositionEnabled(out bool enabled);

        public static bool IsWin11OrLater()
        {
            try { return Environment.OSVersion.Version.Build >= 22000; } catch { return true; }
        }

        public static double QueryDpiScale(Control c)
        {
            try
            {
                using (var g = c.CreateGraphics()) return Math.Max(1.0, g.DpiX / 96.0);
            }
            catch { return 1.0; }
        }

        /// <summary>
        /// 启用 Win11 DWM 全透明玻璃帧：
        /// 配合 Form.BackColor = Color.Black + WebView2.DefaultBackgroundColor = Color.Transparent，
        /// 让窗口外框 100% 隐形无 1px 细线，由 Chromium GPU 亚像素抗锯齿渲染 28px 苹果大圆角与柔和悬浮阴影（零毛刺！）
        /// </summary>
        public static void EnableAntiAliasedTransparentFrame(Form f)
        {
            if (f == null || !f.IsHandleCreated) return;
            try
            {
                bool compEnabled = true;
                try { DwmIsCompositionEnabled(out compEnabled); } catch { }
                if (!compEnabled) return;

                if (IsWin11OrLater())
                {
                    int noRound = DWMWCP_DONOTROUND;
                    DwmSetWindowAttribute(f.Handle, DWMWA_WINDOW_CORNER_PREFERENCE, ref noRound, sizeof(int));
                    uint noBorder = DWMWA_COLOR_NONE;
                    DwmSetWindowAttribute(f.Handle, DWMWA_BORDER_COLOR, ref noBorder, sizeof(uint));
                }
                var margins = new MARGINS { leftWidth = -1, rightWidth = -1, topHeight = -1, bottomHeight = -1 };
                DwmExtendFrameIntoClientArea(f.Handle, ref margins);
            }
            catch { }
        }

        public static void EnsureOnVisibleScreen(Form f)
        {
            if (f == null || f.IsDisposed) return;
            try
            {
                var rect = new Rectangle(f.Location, f.Size);
                bool visibleAny = false;
                foreach (var sc in Screen.AllScreens)
                {
                    var inter = Rectangle.Intersect(rect, sc.WorkingArea);
                    if (inter.Width >= Math.Min(48, f.Width) && inter.Height >= Math.Min(48, f.Height))
                    {
                        visibleAny = true;
                        break;
                    }
                }
                if (visibleAny) return;
                var wa = Screen.PrimaryScreen.WorkingArea;
                int maxLeft = Math.Max(wa.Left + 8, wa.Right - f.Width - 8);
                int maxTop = Math.Max(wa.Top + 8, wa.Bottom - f.Height - 8);
                int nx = Math.Min(Math.Max(wa.Left + 8, f.Left), maxLeft);
                int ny = Math.Min(Math.Max(wa.Top + 8, f.Top), maxTop);
                f.Location = new Point(nx, ny);
            }
            catch { }
        }

        public static void OpenExternalHttpOnly(string uriStr)
        {
            Uri uri;
            if (!Uri.TryCreate(uriStr, UriKind.Absolute, out uri)) return;
            if (!string.Equals(uri.Scheme, "http", StringComparison.OrdinalIgnoreCase) &&
                !string.Equals(uri.Scheme, "https", StringComparison.OrdinalIgnoreCase))
            {
                return;
            }
            try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); } catch { }
        }

        public static GraphicsPath CreateRoundedRectPath(RectangleF rect, float radius)
        {
            var path = new GraphicsPath();
            float d = Math.Max(1f, radius * 2f);
            path.AddArc(rect.X, rect.Y, d, d, 180, 90);
            path.AddArc(rect.Right - d, rect.Y, d, d, 270, 90);
            path.AddArc(rect.Right - d, rect.Bottom - d, d, d, 0, 90);
            path.AddArc(rect.X, rect.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }
    }

    // ==================== 0. 统一苹果 Sequoia 暗色毛玻璃右键菜单（纯土豆 Logo & 系统托盘） ====================
    internal sealed class AppleDarkColorTable : ProfessionalColorTable
    {
        public override Color ToolStripDropDownBackground { get { return Color.FromArgb(24, 28, 42); } }
        public override Color ImageMarginGradientBegin { get { return Color.FromArgb(24, 28, 42); } }
        public override Color ImageMarginGradientMiddle { get { return Color.FromArgb(24, 28, 42); } }
        public override Color ImageMarginGradientEnd { get { return Color.FromArgb(24, 28, 42); } }
        public override Color MenuBorder { get { return Color.FromArgb(62, 68, 88); } }
        public override Color MenuItemBorder { get { return Color.Transparent; } }
        public override Color MenuItemSelected { get { return Color.FromArgb(30, 68, 128); } }
        public override Color SeparatorDark { get { return Color.FromArgb(46, 52, 70); } }
        public override Color SeparatorLight { get { return Color.Transparent; } }
    }

    internal sealed class AppleDarkMenuRenderer : ToolStripProfessionalRenderer
    {
        public bool IsLightTheme { get; set; }

        public AppleDarkMenuRenderer() : base(new AppleDarkColorTable())
        {
            RoundedEdges = false;
        }

        protected override void OnRenderToolStripBackground(ToolStripRenderEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            Color bgCol = IsLightTheme ? Color.FromArgb(247, 249, 253) : Color.FromArgb(24, 28, 42);
            using (var bg = new SolidBrush(bgCol))
            {
                g.FillRectangle(bg, e.AffectedBounds);
            }
        }

        protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var rect = new RectangleF(0.5f, 0.5f, e.ToolStrip.Width - 1.5f, e.ToolStrip.Height - 1.5f);
            Color bdCol = IsLightTheme ? Color.FromArgb(42, 15, 23, 42) : Color.FromArgb(52, 255, 255, 255);
            using (var path = Win32Helper.CreateRoundedRectPath(rect, 11f))
            using (var pen = new Pen(bdCol, 1f))
            {
                g.DrawPath(pen, path);
            }
        }

        protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e)
        {
            var g = e.Graphics;
            int y = e.Item.ContentRectangle.Top + e.Item.ContentRectangle.Height / 2;
            Color sepCol = IsLightTheme ? Color.FromArgb(26, 15, 23, 42) : Color.FromArgb(32, 255, 255, 255);
            using (var pen = new Pen(sepCol, 1f))
            {
                g.DrawLine(pen, 12, y, e.Item.Width - 12, y);
            }
        }

        protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e)
        {
            var item = e.Item as ToolStripMenuItem;
            if (item == null) return;
            string tag = Convert.ToString(item.Tag ?? "");
            if (tag == "header" || !item.Enabled || !item.Selected) return;

            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var rect = new RectangleF(6f, 2f, item.Width - 12f, item.Height - 4f);
            Color fill = tag == "danger"
                ? (IsLightTheme ? Color.FromArgb(230, 255, 79, 68) : Color.FromArgb(66, 255, 105, 97))
                : (IsLightTheme ? Color.FromArgb(235, 0, 122, 255) : Color.FromArgb(74, 10, 132, 255));
            using (var path = Win32Helper.CreateRoundedRectPath(rect, 8f))
            using (var br = new SolidBrush(fill))
            {
                g.FillPath(br, path);
            }
        }

        protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e)
        {
            var item = e.Item as ToolStripMenuItem;
            string tag = item != null ? Convert.ToString(item.Tag ?? "") : "";
            var g = e.Graphics;
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;

            if (tag == "header")
            {
                using (var f = new Font("Microsoft YaHei UI", 8f, FontStyle.Bold))
                {
                    var r = new Rectangle(14, 0, e.Item.Width - 24, e.Item.Height);
                    Color hc = IsLightTheme ? Color.FromArgb(100, 116, 139) : Color.FromArgb(156, 168, 194);
                    TextRenderer.DrawText(g, e.Text, f, r, hc, TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
                }
                return;
            }

            DrawMenuVectorIcon(g, item, tag, IsLightTheme);

            Color textColor;
            if (!e.Item.Enabled) textColor = IsLightTheme ? Color.FromArgb(148, 163, 184) : Color.FromArgb(108, 118, 140);
            else if (tag == "danger" && e.Item.Selected) textColor = Color.White;
            else if (tag == "danger") textColor = IsLightTheme ? Color.FromArgb(220, 38, 38) : Color.FromArgb(255, 146, 140);
            else if (e.Item.Selected) textColor = Color.White;
            else textColor = IsLightTheme ? Color.FromArgb(20, 26, 40) : Color.FromArgb(244, 247, 253);

            string mainText = e.Text ?? "";
            string rightMeta = "";
            int tabIdx = mainText.IndexOf('\t');
            if (tabIdx >= 0)
            {
                rightMeta = mainText.Substring(tabIdx + 1);
                mainText = mainText.Substring(0, tabIdx);
            }

            var textRect = new Rectangle(36, 0, e.Item.Width - 48, e.Item.Height);
            TextRenderer.DrawText(g, mainText, e.TextFont, textRect, textColor, TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);

            if (!string.IsNullOrEmpty(rightMeta))
            {
                using (var mf = new Font("Microsoft YaHei UI", 8f, FontStyle.Regular))
                {
                    Color metaColor = e.Item.Selected
                        ? Color.FromArgb(230, 242, 255)
                        : (!e.Item.Enabled ? Color.FromArgb(130, 142, 166) : (IsLightTheme ? Color.FromArgb(100, 116, 139) : Color.FromArgb(158, 170, 198)));
                    TextRenderer.DrawText(g, rightMeta, mf, textRect, metaColor, TextFormatFlags.Right | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
                }
            }
        }

        protected override void OnRenderItemCheck(ToolStripItemImageRenderEventArgs e)
        {
        }

        private static void DrawMenuVectorIcon(Graphics g, ToolStripMenuItem item, string tag, bool isLight)
        {
            if (item == null) return;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            int cx = 14;
            int cy = (item.Height - 14) / 2;

            Color iconColor;
            if (!item.Enabled) iconColor = isLight ? Color.FromArgb(160, 174, 192) : Color.FromArgb(95, 106, 128);
            else if (tag == "danger") iconColor = item.Selected ? Color.White : (isLight ? Color.FromArgb(220, 38, 38) : Color.FromArgb(255, 126, 118));
            else if (item.Selected) iconColor = Color.White;
            else iconColor = isLight ? Color.FromArgb(0, 122, 255) : Color.FromArgb(126, 196, 255);

            using (var pen = new Pen(iconColor, 1.5f) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round })
            {
                if (tag == "expand")
                {
                    g.DrawLines(pen, new[] { new Point(cx + 8, cy + 1), new Point(cx + 13, cy + 1), new Point(cx + 13, cy + 6) });
                    g.DrawLine(pen, cx + 13, cy + 1, cx + 8, cy + 6);
                    g.DrawLines(pen, new[] { new Point(cx + 6, cy + 13), new Point(cx + 1, cy + 13), new Point(cx + 1, cy + 8) });
                    g.DrawLine(pen, cx + 1, cy + 13, cx + 6, cy + 8);
                }
                else if (tag == "shrink")
                {
                    g.DrawLines(pen, new[] { new Point(cx + 6, cy + 1), new Point(cx + 6, cy + 6), new Point(cx + 1, cy + 6) });
                    g.DrawLine(pen, cx + 1, cy + 1, cx + 6, cy + 6);
                    g.DrawLines(pen, new[] { new Point(cx + 8, cy + 13), new Point(cx + 8, cy + 8), new Point(cx + 13, cy + 8) });
                    g.DrawLine(pen, cx + 13, cy + 13, cx + 8, cy + 8);
                }
                else if (tag == "voice")
                {
                    g.DrawEllipse(pen, cx + 4, cy + 1, 6, 7);
                    g.DrawArc(pen, cx + 2, cy + 4, 10, 7, 15, 150);
                    g.DrawLine(pen, cx + 7, cy + 11, cx + 7, cy + 13);
                }
                else if (tag == "history")
                {
                    g.DrawEllipse(pen, cx + 1, cy + 1, 12, 12);
                    g.DrawLine(pen, cx + 7, cy + 4, cx + 7, cy + 7);
                    g.DrawLine(pen, cx + 7, cy + 7, cx + 10, cy + 9);
                }
                else if (tag == "settings")
                {
                    g.DrawEllipse(pen, cx + 4, cy + 4, 6, 6);
                    g.DrawEllipse(pen, cx + 1, cy + 1, 12, 12);
                }
                else if (tag == "toggle")
                {
                    if (item.Checked)
                    {
                        using (var chkPen = new Pen(Color.FromArgb(48, 209, 88), 1.85f) { StartCap = LineCap.Round, EndCap = LineCap.Round })
                        {
                            g.DrawLines(chkPen, new[] { new Point(cx + 2, cy + 7), new Point(cx + 6, cy + 11), new Point(cx + 12, cy + 3) });
                        }
                    }
                    else
                    {
                        using (var dimPen = new Pen(Color.FromArgb(110, 122, 148), 1.3f))
                        {
                            g.DrawEllipse(dimPen, cx + 3, cy + 3, 8, 8);
                        }
                    }
                }
                else if (tag == "tray")
                {
                    g.DrawRectangle(pen, cx + 1, cy + 7, 12, 5);
                    g.DrawLine(pen, cx + 7, cy + 1, cx + 7, cy + 6);
                    g.DrawLines(pen, new[] { new Point(cx + 4, cy + 4), new Point(cx + 7, cy + 7), new Point(cx + 10, cy + 4) });
                }
                else if (tag == "update")
                {
                    g.DrawArc(pen, cx + 1, cy + 1, 12, 12, -35, 290);
                    g.DrawLines(pen, new[] { new Point(cx + 9, cy + 1), new Point(cx + 13, cy + 2), new Point(cx + 11, cy + 6) });
                }
                else if (tag == "danger")
                {
                    g.DrawArc(pen, cx + 2, cy + 2, 10, 10, -55, 290);
                    g.DrawLine(pen, cx + 7, cy + 1, cx + 7, cy + 6);
                }
            }
        }
    }

    internal sealed class AppleDarkContextMenuStrip : ContextMenuStrip
    {
        private readonly AppleDarkMenuRenderer _menuRenderer;

        public AppleDarkContextMenuStrip()
        {
            _menuRenderer = new AppleDarkMenuRenderer();
            Renderer = _menuRenderer;
            ShowImageMargin = false;
            ShowCheckMargin = false;
            BackColor = Color.FromArgb(24, 28, 42);
            ForeColor = Color.FromArgb(244, 247, 253);
            Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Regular);
            Padding = new Padding(0, 6, 0, 6);
            DropShadowEnabled = true;
        }

        public void SetLightTheme(bool isLight)
        {
            _menuRenderer.IsLightTheme = isLight;
            BackColor = isLight ? Color.FromArgb(247, 249, 253) : Color.FromArgb(24, 28, 42);
            ForeColor = isLight ? Color.FromArgb(20, 26, 40) : Color.FromArgb(244, 247, 253);
            if (IsHandleCreated)
            {
                try
                {
                    int dark = isLight ? 0 : 1;
                    Win32Helper.DwmSetWindowAttribute(Handle, Win32Helper.DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int));
                }
                catch { }
            }
            Invalidate();
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            try
            {
                int dark = 1;
                Win32Helper.DwmSetWindowAttribute(Handle, Win32Helper.DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int));
                if (Win32Helper.IsWin11OrLater())
                {
                    int round = Win32Helper.DWMWCP_ROUND;
                    Win32Helper.DwmSetWindowAttribute(Handle, Win32Helper.DWMWA_WINDOW_CORNER_PREFERENCE, ref round, sizeof(int));
                }
            }
            catch { }
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            if (!Win32Helper.IsWin11OrLater() && Width > 24 && Height > 24)
            {
                try
                {
                    using (var path = Win32Helper.CreateRoundedRectPath(new RectangleF(0, 0, Width, Height), 11f))
                    {
                        var old = Region;
                        Region = new Region(path);
                        if (old != null) old.Dispose();
                    }
                }
                catch { }
            }
        }
    }

    // ==================== 1. 纯圆脸土豆桌面宠物窗口（全新 Apple 3D 液态玻璃图标） ====================
    public class PotatoPetForm : Form
    {
        private const int WS_EX_LAYERED = 0x80000;
        private const int WS_EX_TOOLWINDOW = 0x00000080;
        private const int ULW_ALPHA = 0x02;
        private const byte AC_SRC_OVER = 0x00;
        private const byte AC_SRC_ALPHA = 0x01;

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT { public int x, y; }
        [StructLayout(LayoutKind.Sequential)]
        private struct SIZE { public int cx, cy; }
        [StructLayout(LayoutKind.Sequential, Pack = 1)]
        private struct BLENDFUNCTION
        {
            public byte BlendOp;
            public byte BlendFlags;
            public byte SourceConstantAlpha;
            public byte AlphaFormat;
        }

        [DllImport("user32.dll", ExactSpelling = true, SetLastError = true)]
        private static extern bool UpdateLayeredWindow(IntPtr hwnd, IntPtr hdcDst, ref POINT pptDst, ref SIZE psize,
            IntPtr hdcSrc, ref POINT pptSrc, int crKey, ref BLENDFUNCTION pblend, int dwFlags);
        [DllImport("user32.dll", ExactSpelling = true, SetLastError = true)]
        private static extern IntPtr GetDC(IntPtr hWnd);
        [DllImport("user32.dll", ExactSpelling = true, SetLastError = true)]
        private static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);
        [DllImport("gdi32.dll", ExactSpelling = true, SetLastError = true)]
        private static extern IntPtr CreateCompatibleDC(IntPtr hDC);
        [DllImport("gdi32.dll", ExactSpelling = true, SetLastError = true)]
        private static extern bool DeleteDC(IntPtr hdc);
        [DllImport("gdi32.dll", ExactSpelling = true, SetLastError = true)]
        private static extern IntPtr SelectObject(IntPtr hDC, IntPtr hObject);
        [DllImport("gdi32.dll", ExactSpelling = true, SetLastError = true)]
        private static extern bool DeleteObject(IntPtr hObject);

        private Bitmap _avatarBmp;
        private readonly System.Windows.Forms.Timer _breathTimer;
        private readonly System.Windows.Forms.Timer _singleClickTimer;
        private double _phase = 0;
        private bool _dragging = false;
        private bool _moved = false;
        private bool _recording = false;
        private bool _reduceMotion = false;
        private bool _hovered = false;
        private DateTime _lastClickAt = DateTime.MinValue;
        private Point _downMouse;
        private Point _downLoc;

        public event Action ClickedOpen;
        public event Action DoubleClickedVoice;

        protected override CreateParams CreateParams
        {
            get
            {
                var cp = base.CreateParams;
                cp.ExStyle |= WS_EX_LAYERED | WS_EX_TOOLWINDOW;
                return cp;
            }
        }

        public PotatoPetForm(string avatarPngPath, ContextMenuStrip menu)
        {
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            Size = new Size(96, 96);
            ContextMenuStrip = menu;
            Cursor = Cursors.Hand;

            var wa = Screen.PrimaryScreen.WorkingArea;
            Location = new Point(wa.Right - 118, wa.Bottom - 146);

            if (File.Exists(avatarPngPath))
            {
                try
                {
                    byte[] bytes = File.ReadAllBytes(avatarPngPath);
                    using (var ms = new MemoryStream(bytes))
                    using (var tmp = new Bitmap(ms))
                    {
                        _avatarBmp = new Bitmap(tmp);
                    }
                }
                catch { }
            }

            _singleClickTimer = new System.Windows.Forms.Timer { Interval = 240 };
            _singleClickTimer.Tick += (s, e) =>
            {
                _singleClickTimer.Stop();
                if (ClickedOpen != null) ClickedOpen();
            };

            MouseEnter += (s, e) => { _hovered = true; RenderPetFrame(); };
            MouseLeave += (s, e) => { _hovered = false; RenderPetFrame(); };
            MouseCaptureChanged += (s, e) => { _dragging = false; };
            VisibleChanged += (s, e) => { if (!Visible) _dragging = false; };
            MouseDown += (s, e) =>
            {
                if (e.Button == MouseButtons.Left)
                {
                    _dragging = true;
                    _moved = false;
                    _downMouse = Control.MousePosition;
                    _downLoc = Location;
                }
            };
            MouseMove += (s, e) =>
            {
                if (!_dragging) return;
                var cur = Control.MousePosition;
                int dx = cur.X - _downMouse.X;
                int dy = cur.Y - _downMouse.Y;
                if (Math.Abs(dx) > 4 || Math.Abs(dy) > 4) _moved = true;
                if (_moved)
                {
                    var curWa = Screen.FromPoint(cur).WorkingArea;
                    int nx = Math.Min(Math.Max(curWa.Left, _downLoc.X + dx), curWa.Right - Width);
                    int ny = Math.Min(Math.Max(curWa.Top, _downLoc.Y + dy), curWa.Bottom - Height);
                    Location = new Point(nx, ny);
                }
            };
            MouseUp += (s, e) =>
            {
                if (e.Button == MouseButtons.Left)
                {
                    _dragging = false;
                    if (_moved) return;
                    var now = DateTime.UtcNow;
                    if ((now - _lastClickAt).TotalMilliseconds <= 280)
                    {
                        _singleClickTimer.Stop();
                        _lastClickAt = DateTime.MinValue;
                        if (DoubleClickedVoice != null) DoubleClickedVoice();
                    }
                    else
                    {
                        _lastClickAt = now;
                        _singleClickTimer.Stop();
                        _singleClickTimer.Start();
                    }
                }
            };

            _breathTimer = new System.Windows.Forms.Timer { Interval = 72 };
            _breathTimer.Tick += (s, e) =>
            {
                if (!Visible || _dragging) return;
                if (_reduceMotion && !_recording) return;
                _phase += _recording ? 0.24 : 0.11;
                RenderPetFrame();
            };
            _breathTimer.Start();
            Shown += (s, e) => RenderPetFrame();
        }

        public void SetAvatar(string avatarPngPath)
        {
            if (string.IsNullOrEmpty(avatarPngPath) || !File.Exists(avatarPngPath)) return;
            try
            {
                byte[] bytes = File.ReadAllBytes(avatarPngPath);
                Bitmap nextBmp;
                using (var ms = new MemoryStream(bytes))
                using (var tmp = new Bitmap(ms))
                {
                    nextBmp = new Bitmap(tmp);
                }
                var old = _avatarBmp;
                _avatarBmp = nextBmp;
                if (old != null) old.Dispose();
                if (Visible) RenderPetFrame();
            }
            catch { }
        }

        public void SetRecording(bool active)
        {
            _recording = active;
            if (Visible) RenderPetFrame();
        }

        public void SetReduceMotion(bool reduce)
        {
            _reduceMotion = reduce;
            if (reduce) _phase = 0;
            if (Visible) RenderPetFrame();
        }

        public void RenderPetFrame()
        {
            if (!IsHandleCreated) return;
            using (var frame = new Bitmap(96, 96, PixelFormat.Format32bppPArgb))
            {
                using (var g = Graphics.FromImage(frame))
                {
                    g.SmoothingMode = SmoothingMode.HighQuality;
                    g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                    g.Clear(Color.Transparent);

                    float lift = (_reduceMotion && !_recording) ? 0f : (float)(Math.Sin(_phase) * 2.2);
                    float hoverBoost = _hovered ? 2.5f : 0f;

                    // 柔和悬浮底影
                    using (var shadow = new SolidBrush(Color.FromArgb(_hovered ? 78 : 58, 6, 8, 16)))
                    {
                        g.FillEllipse(shadow, 24, 82, 48, 8);
                    }

                    // 液态微光晕（悬停略亮，录音时切换为苹果珊瑚红脉冲波环）
                    using (var path = new GraphicsPath())
                    {
                        path.AddEllipse(6, 6 + lift, 84, 84);
                        using (var pgb = new PathGradientBrush(path))
                        {
                            pgb.CenterColor = _recording
                                ? Color.FromArgb(135, 255, 108, 96)
                                : Color.FromArgb(_hovered ? 95 : 58, 140, 195, 255);
                            pgb.SurroundColors = new[] { Color.FromArgb(0, 140, 195, 255) };
                            g.FillEllipse(pgb, 6, 6 + lift, 84, 84);
                        }
                    }

                    if (_recording)
                    {
                        float pulse = (float)((Math.Sin(_phase * 1.4) + 1.0) * 0.5);
                        float pad = 4f + pulse * 5f;
                        int alpha = (int)(210 - pulse * 145);
                        using (var pen = new Pen(Color.FromArgb(Math.Max(20, alpha), 255, 118, 106), 2.4f))
                        {
                            g.DrawEllipse(pen, pad, pad + lift * 0.5f, 96 - pad * 2, 96 - pad * 2);
                        }
                    }

                    if (_avatarBmp != null)
                    {
                        float sz = 74f + hoverBoost;
                        float x = (96f - sz) / 2f;
                        float y = 7f + lift - hoverBoost * 0.4f;
                        g.DrawImage(_avatarBmp, new RectangleF(x, y, sz, sz));
                    }
                }
                ApplyLayeredBitmap(frame);
            }
        }

        private void ApplyLayeredBitmap(Bitmap bmp)
        {
            IntPtr screenDc = GetDC(IntPtr.Zero);
            if (screenDc == IntPtr.Zero) return;
            IntPtr memDc = CreateCompatibleDC(screenDc);
            IntPtr hBmp = IntPtr.Zero;
            IntPtr oldBmp = IntPtr.Zero;
            try
            {
                if (memDc == IntPtr.Zero) return;
                hBmp = bmp.GetHbitmap(Color.FromArgb(0));
                oldBmp = SelectObject(memDc, hBmp);
                var size = new SIZE { cx = bmp.Width, cy = bmp.Height };
                var src = new POINT { x = 0, y = 0 };
                var topPos = new POINT { x = Left, y = Top };
                var blend = new BLENDFUNCTION
                {
                    BlendOp = AC_SRC_OVER,
                    BlendFlags = 0,
                    SourceConstantAlpha = 255,
                    AlphaFormat = AC_SRC_ALPHA
                };
                UpdateLayeredWindow(Handle, screenDc, ref topPos, ref size, memDc, ref src, 0, ref blend, ULW_ALPHA);
            }
            finally
            {
                ReleaseDC(IntPtr.Zero, screenDc);
                if (hBmp != IntPtr.Zero)
                {
                    SelectObject(memDc, oldBmp);
                    DeleteObject(hBmp);
                }
                if (memDc != IntPtr.Zero) DeleteDC(memDc);
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _breathTimer.Stop();
                _breathTimer.Dispose();
                _singleClickTimer.Stop();
                _singleClickTimer.Dispose();
                if (_avatarBmp != null) _avatarBmp.Dispose();
            }
            base.Dispose(disposing);
        }
    }

    // ==================== 2. 独立偏好设置窗口（macOS 双栏 · 零毛刺透明大圆角） ====================
    public class SettingsForm : Form
    {
        private readonly WebView2 _webView;
        private readonly Func<Task<CoreWebView2Environment>> _envTaskGetter;
        private readonly Action<Dictionary<string, object>> _onSettingsSaved;
        private readonly Action _onEnsureBackend;
        private readonly Action _onExitForUpdate;
        private readonly Queue<KeyValuePair<string, object>> _pendingActions = new Queue<KeyValuePair<string, object>>();
        private bool _initializing = false;
        private bool _initialized = false;
        private bool _pageReady = false;
        private bool _hasShownOnce = false;
        private bool _reallyClosing = false;
        private double _dpiScale = 1.0;

        public SettingsForm(Icon appIcon, Func<Task<CoreWebView2Environment>> envTaskGetter,
            Action<Dictionary<string, object>> onSettingsSaved, Action onEnsureBackend, Action onExitForUpdate)
        {
            _envTaskGetter = envTaskGetter;
            _onSettingsSaved = onSettingsSaved;
            _onEnsureBackend = onEnsureBackend;
            _onExitForUpdate = onExitForUpdate;

            Text = "偏好设置 · （土豆姐版）提示词翻译器";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen;
            ShowInTaskbar = true;
            TopMost = true;
            Icon = appIcon;
            // 纯黑背景 + DwmExtendFrameIntoClientArea(-1) => 100% 透明画布，零锯齿毛刺！
            BackColor = Color.Black;

            _dpiScale = Win32Helper.QueryDpiScale(this);
            var wa = Screen.PrimaryScreen.WorkingArea;
            // 包含四周各 22px 透明柔和阴影留白（内部苹果双栏设置窗 760×668，首屏完整露出全部操作）
            int initW = Math.Min((int)(804 * _dpiScale), wa.Width - 24);
            int initH = Math.Min((int)(712 * _dpiScale), wa.Height - 24);
            Size = new Size(Math.Max(600, initW), Math.Max(520, initH));

            _webView = new WebView2();
            _webView.Dock = DockStyle.Fill;
            _webView.DefaultBackgroundColor = Color.Transparent;
            Controls.Add(_webView);

            VisibleChanged += (s, e) => SyncHostVisibility();
            FormClosing += (s, e) =>
            {
                if (!_reallyClosing && e.CloseReason == CloseReason.UserClosing)
                {
                    e.Cancel = true;
                    HideSafely();
                }
            };
        }

        private bool _lastHostVis = false;
        private int _gpuFailCount = 0;
        private int _navFailCount = 0;

        private void SyncHostVisibility()
        {
            bool vis = Visible && WindowState != FormWindowState.Minimized;
            if (vis == _lastHostVis) return;
            _lastHostVis = vis;
            PostAction("host-visible", vis);
        }

        private void HideSafely()
        {
            try { Win32Helper.ReleaseCapture(); } catch { }
            if (_webView != null && !_webView.IsDisposed) _webView.Visible = false;
            Hide();
            Win32Helper.ScheduleSuspendWebView(_webView, this, 1800);
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            _dpiScale = Win32Helper.QueryDpiScale(this);
            Win32Helper.EnableAntiAliasedTransparentFrame(this);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == Win32Helper.WM_DPICHANGED)
            {
                int newDpi = m.WParam.ToInt32() & 0xFFFF;
                if (newDpi >= 72) _dpiScale = newDpi / 96.0;
                Win32Helper.EnableAntiAliasedTransparentFrame(this);
            }
            base.WndProc(ref m);
        }

        public async void OpenAndActivate(bool topMost, string initialAction = null)
        {
            TopMost = topMost;
            if (_webView != null && !_webView.IsDisposed) _webView.Visible = true;
            if (_hasShownOnce)
            {
                Win32Helper.EnsureOnVisibleScreen(this);
            }

            Show();
            _hasShownOnce = true;
            WindowState = FormWindowState.Normal;
            Win32Helper.EnableAntiAliasedTransparentFrame(this);
            Activate();
            BringToFront();

            if (!string.IsNullOrEmpty(initialAction))
            {
                PostAction(initialAction, null);
            }

            if (!_initialized && !_initializing)
            {
                _initializing = true;
                try
                {
                    var env = await _envTaskGetter();
                    if (IsDisposed || _reallyClosing) return;
                    await _webView.EnsureCoreWebView2Async(env);
                    if (IsDisposed || _reallyClosing) return;
                    _webView.DefaultBackgroundColor = Color.Transparent;
                    _webView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
                    _webView.CoreWebView2.Settings.AreDevToolsEnabled = false;
                    _webView.CoreWebView2.Settings.IsStatusBarEnabled = false;
                    _webView.CoreWebView2.WebMessageReceived += OnWebMessage;
                    _webView.CoreWebView2.ProcessFailed += (s, args) =>
                    {
                        if (args.ProcessFailedKind == CoreWebView2ProcessFailedKind.GpuProcessExited)
                        {
                            if (++_gpuFailCount > 2) return;
                        }
                        Task.Delay(1800).ContinueWith(_ =>
                        {
                            Win32Helper.SafeBeginInvoke(this, () => { if (!_reallyClosing && _webView.CoreWebView2 != null) _webView.CoreWebView2.Reload(); });
                        });
                    };
                    _webView.CoreWebView2.NavigationCompleted += (s, args) =>
                    {
                        if (args.IsSuccess)
                        {
                            _navFailCount = 0;
                            _pageReady = true;
                            FlushPendingActions();
                        }
                        else if (!IsDisposed && !_reallyClosing && _navFailCount < 5)
                        {
                            int backoff = Math.Min(12000, 1200 * (1 << Math.Min(3, _navFailCount++)));
                            Task.Delay(backoff).ContinueWith(_ =>
                            {
                                Win32Helper.SafeBeginInvoke(this, () => { if (!_reallyClosing && _webView.CoreWebView2 != null) _webView.CoreWebView2.Navigate("http://127.0.0.1:18765/?host=1&view=settings"); });
                            });
                        }
                    };
                    _webView.CoreWebView2.NewWindowRequested += (s, args) =>
                    {
                        args.Handled = true;
                        Win32Helper.OpenExternalHttpOnly(args.Uri);
                    };
                    _webView.CoreWebView2.Navigate("http://127.0.0.1:18765/?host=1&view=settings");
                    _initialized = true;
                }
                catch { }
                finally { _initializing = false; }
            }
            else if (_initialized)
            {
                PostAction("refresh-settings", null);
            }
        }

        private void FlushPendingActions()
        {
            while (_pendingActions.Count > 0)
            {
                var item = _pendingActions.Dequeue();
                PostAction(item.Key, item.Value);
            }
        }

        private void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                string raw = e.TryGetWebMessageAsString();
                var ser = new JavaScriptSerializer();
                var data = ser.Deserialize<Dictionary<string, object>>(raw);
                if (data == null || !data.ContainsKey("action")) return;
                string action = Convert.ToString(data["action"]);

                Win32Helper.SafeBeginInvoke(this, () =>
                {
                    if (action == "drag")
                    {
                        Win32Helper.BeginSafeDrag(this);
                    }
                    else if (action == "close-settings-window")
                    {
                        HideSafely();
                    }
                    else if (action == "minimize-settings-window")
                    {
                        WindowState = FormWindowState.Minimized;
                    }
                    else if (action == "ensure-backend")
                    {
                        if (_onEnsureBackend != null) _onEnsureBackend();
                    }
                    else if (action == "exit-for-update")
                    {
                        if (_onExitForUpdate != null) _onExitForUpdate();
                    }
                    else if (action == "settings-saved")
                    {
                        if (_onSettingsSaved != null) _onSettingsSaved(data);
                    }
                });
            }
            catch { }
        }

        public void PostAction(string action, object value)
        {
            try
            {
                if (_webView == null || _webView.IsDisposed || _webView.CoreWebView2 == null || !_pageReady)
                {
                    if (_pendingActions.Count < 16) _pendingActions.Enqueue(new KeyValuePair<string, object>(action, value));
                    return;
                }
                var obj = new Dictionary<string, object> { { "action", action } };
                if (value != null) obj["value"] = value;
                _webView.CoreWebView2.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(obj));
            }
            catch { }
        }

        public void ForceClose()
        {
            _reallyClosing = true;
            try { if (_webView != null && !_webView.IsDisposed) _webView.Dispose(); } catch { }
            try { Close(); Dispose(); } catch { }
        }
    }

    // ==================== 2B. 独立历史数据工作台窗口（macOS 双栏仪表盘 · 零毛刺透明大圆角） ====================
    public class HistoryForm : Form
    {
        private readonly WebView2 _webView;
        private readonly Func<Task<CoreWebView2Environment>> _envTaskGetter;
        private readonly Action<string> _onRerunSource;
        private readonly Action _onHistoryChanged;
        private bool _initializing = false;
        private bool _initialized = false;
        private bool _hasShownOnce = false;
        private bool _reallyClosing = false;
        private double _dpiScale = 1.0;

        public HistoryForm(Icon appIcon, Func<Task<CoreWebView2Environment>> envTaskGetter,
            Action<string> onRerunSource, Action onHistoryChanged)
        {
            _envTaskGetter = envTaskGetter;
            _onRerunSource = onRerunSource;
            _onHistoryChanged = onHistoryChanged;

            Text = "历史与数据洞察 · （土豆姐版）提示词翻译器";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen;
            ShowInTaskbar = true;
            TopMost = true;
            Icon = appIcon;
            BackColor = Color.Black;

            _dpiScale = Win32Helper.QueryDpiScale(this);
            var wa = Screen.PrimaryScreen.WorkingArea;
            int initW = Math.Min((int)(1024 * _dpiScale), wa.Width - 24);
            int initH = Math.Min((int)(724 * _dpiScale), wa.Height - 28);
            Size = new Size(Math.Max(760, initW), Math.Max(520, initH));

            _webView = new WebView2();
            _webView.Dock = DockStyle.Fill;
            _webView.DefaultBackgroundColor = Color.Transparent;
            Controls.Add(_webView);

            VisibleChanged += (s, e) => SyncHostVisibility();
            FormClosing += (s, e) =>
            {
                if (!_reallyClosing && e.CloseReason == CloseReason.UserClosing)
                {
                    e.Cancel = true;
                    HideSafely();
                }
            };
        }

        private bool _lastHostVis = false;
        private int _gpuFailCount = 0;
        private int _navFailCount = 0;

        private void SyncHostVisibility()
        {
            bool vis = Visible && WindowState != FormWindowState.Minimized;
            if (vis == _lastHostVis) return;
            _lastHostVis = vis;
            PostAction("host-visible", vis);
        }

        private void HideSafely()
        {
            try { Win32Helper.ReleaseCapture(); } catch { }
            if (_webView != null && !_webView.IsDisposed) _webView.Visible = false;
            Hide();
            Win32Helper.ScheduleSuspendWebView(_webView, this, 1800);
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            _dpiScale = Win32Helper.QueryDpiScale(this);
            Win32Helper.EnableAntiAliasedTransparentFrame(this);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == Win32Helper.WM_DPICHANGED)
            {
                int newDpi = m.WParam.ToInt32() & 0xFFFF;
                if (newDpi >= 72) _dpiScale = newDpi / 96.0;
                Win32Helper.EnableAntiAliasedTransparentFrame(this);
            }
            base.WndProc(ref m);
        }

        public async void OpenAndActivate(bool topMost)
        {
            TopMost = topMost;
            if (_webView != null && !_webView.IsDisposed) _webView.Visible = true;
            if (_hasShownOnce)
            {
                Win32Helper.EnsureOnVisibleScreen(this);
            }

            Show();
            _hasShownOnce = true;
            WindowState = FormWindowState.Normal;
            Win32Helper.EnableAntiAliasedTransparentFrame(this);
            Activate();
            BringToFront();

            if (!_initialized && !_initializing)
            {
                _initializing = true;
                try
                {
                    var env = await _envTaskGetter();
                    if (IsDisposed || _reallyClosing) return;
                    await _webView.EnsureCoreWebView2Async(env);
                    if (IsDisposed || _reallyClosing) return;
                    _webView.DefaultBackgroundColor = Color.Transparent;
                    _webView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
                    _webView.CoreWebView2.Settings.AreDevToolsEnabled = false;
                    _webView.CoreWebView2.Settings.IsStatusBarEnabled = false;
                    _webView.CoreWebView2.WebMessageReceived += OnWebMessage;
                    _webView.CoreWebView2.ProcessFailed += (s, args) =>
                    {
                        if (args.ProcessFailedKind == CoreWebView2ProcessFailedKind.GpuProcessExited)
                        {
                            if (++_gpuFailCount > 2) return;
                        }
                        Task.Delay(1800).ContinueWith(_ =>
                        {
                            Win32Helper.SafeBeginInvoke(this, () => { if (!_reallyClosing && _webView.CoreWebView2 != null) _webView.CoreWebView2.Reload(); });
                        });
                    };
                    _webView.CoreWebView2.NavigationCompleted += (s, args) =>
                    {
                        if (args.IsSuccess)
                        {
                            _navFailCount = 0;
                        }
                        else if (!IsDisposed && !_reallyClosing && _navFailCount < 5)
                        {
                            int backoff = Math.Min(12000, 1200 * (1 << Math.Min(3, _navFailCount++)));
                            Task.Delay(backoff).ContinueWith(_ =>
                            {
                                Win32Helper.SafeBeginInvoke(this, () => { if (!_reallyClosing && _webView.CoreWebView2 != null) _webView.CoreWebView2.Navigate("http://127.0.0.1:18765/?host=1&view=history"); });
                            });
                        }
                    };
                    _webView.CoreWebView2.NewWindowRequested += (s, args) =>
                    {
                        args.Handled = true;
                        Win32Helper.OpenExternalHttpOnly(args.Uri);
                    };
                    _webView.CoreWebView2.Navigate("http://127.0.0.1:18765/?host=1&view=history");
                    _initialized = true;
                }
                catch (Exception ex)
                {
                    try
                    {
                        string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                        string logDir = Path.Combine(localApp, "PromptMythmaker", "data");
                        Directory.CreateDirectory(logDir);
                        File.AppendAllText(Path.Combine(logDir, "host_error.log"),
                            DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " [HistoryForm] " + ex.Message + Environment.NewLine, Encoding.UTF8);
                    }
                    catch { }
                }
                finally { _initializing = false; }
            }
            else if (_initialized)
            {
                PostAction("refresh-history", null);
            }
        }

        private void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                string raw = e.TryGetWebMessageAsString();
                var ser = new JavaScriptSerializer();
                var data = ser.Deserialize<Dictionary<string, object>>(raw);
                if (data == null || !data.ContainsKey("action")) return;
                string action = Convert.ToString(data["action"]);

                Win32Helper.SafeBeginInvoke(this, () =>
                {
                    if (action == "drag")
                    {
                        Win32Helper.BeginSafeDrag(this);
                    }
                    else if (action == "close-history-window")
                    {
                        HideSafely();
                    }
                    else if (action == "minimize-history-window")
                    {
                        WindowState = FormWindowState.Minimized;
                    }
                    else if (action == "rerun-from-history")
                    {
                        string src = data.ContainsKey("source") ? Convert.ToString(data["source"]) : "";
                        if (!string.IsNullOrWhiteSpace(src) && _onRerunSource != null) _onRerunSource(src);
                    }
                    else if (action == "history-changed")
                    {
                        if (_onHistoryChanged != null) _onHistoryChanged();
                    }
                });
            }
            catch { }
        }

        public void PostAction(string action, object value)
        {
            try
            {
                if (_webView.CoreWebView2 == null) return;
                var obj = new Dictionary<string, object> { { "action", action } };
                if (value != null) obj["value"] = value;
                _webView.CoreWebView2.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(obj));
            }
            catch { }
        }

        public void ForceClose()
        {
            _reallyClosing = true;
            try { if (_webView != null && !_webView.IsDisposed) _webView.Dispose(); } catch { }
            try { Close(); Dispose(); } catch { }
        }
    }

    // ==================== 3. 主浮窗：零毛刺全透明抗锯齿 28px 苹果液态指挥台 ====================
    public class FloatingForm : Form
    {
        private const int HOTKEY_TOGGLE = 9001;
        private const int HOTKEY_VOICE = 9002;
        private const uint MOD_ALT = 0x0001;
        private const uint MOD_CONTROL = 0x0002;
        private const uint MOD_SHIFT = 0x0004;
        private const uint MOD_NOREPEAT = 0x4000;

        [DllImport("user32.dll")]
        private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);
        [DllImport("user32.dll")]
        private static extern bool UnregisterHotKey(IntPtr hWnd, int id);

        private readonly string _rootDir;
        private readonly string _dataRootDir;
        private readonly WebView2 _webView;
        private readonly NotifyIcon _trayIcon;
        private readonly AppleDarkContextMenuStrip _sharedMenu;
        private readonly PotatoPetForm _petForm;
        private readonly SettingsForm _settingsForm;
        private readonly HistoryForm _historyForm;
        private readonly ToolStripMenuItem _expandMenu;
        private readonly ToolStripMenuItem _shrinkMenu;
        private readonly ToolStripMenuItem _hideTrayMenu;
        private readonly ToolStripMenuItem _topMostMenu;
        private readonly ToolStripMenuItem _gameModeMenu;
        private readonly TaskCompletionSource<CoreWebView2Environment> _envTcs = new TaskCompletionSource<CoreWebView2Environment>();
        private readonly object _backendLock = new object();
        private readonly System.Windows.Forms.Timer _watchdogTimer;
        private readonly System.Windows.Forms.Timer _blurPetTimer;
        private readonly bool _ownsCustomIcon;
        private Process _backendProc;
        private volatile bool _reallyExiting = false;
        private volatile bool _cleanedUp = false;
        private Thread _wakeListenerThread;
        private EventWaitHandle _wakeEvent;
        private bool _gameMode = false;
        private bool _autoPetOnBlur = false;
        private bool _reduceMotion = false;
        private string _skin = "midnight";
        private string _avatar = "potato";
        private string _hotkeyToggle = "Alt+Space";
        private string _hotkeyVoice = "Alt+V";
        private double _dpiScale = 1.0;
        private bool _lastHostVis = true;
        private int _gpuFailCount = 0;
        private int _navFailCount = 0;

        private static string ResolveDataRoot(string rootDir)
        {
            string localApp = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PromptMythmaker");
            if (File.Exists(Path.Combine(rootDir, "installed.flag")))
            {
                Directory.CreateDirectory(localApp);
                return localApp;
            }
            try
            {
                string portableData = Path.Combine(rootDir, "data");
                Directory.CreateDirectory(portableData);
                string probe = Path.Combine(portableData, ".host_wtest_" + Process.GetCurrentProcess().Id);
                File.WriteAllText(probe, "ok");
                File.Delete(probe);
                return rootDir;
            }
            catch
            {
                Directory.CreateDirectory(localApp);
                return localApp;
            }
        }

        private string ResolveAvatarPath(string avatarId)
        {
            string file = "Avatar.png";
            if (avatarId == "cat") file = "avatar_cat.png";
            else if (avatarId == "shiba") file = "avatar_shiba.png";
            else if (avatarId == "bot") file = "avatar_bot.png";
            else if (avatarId == "fox") file = "avatar_fox.png";
            else if (avatarId == "labubu_pink") file = "avatar_labubu_pink.png";
            else if (avatarId == "labubu_mint") file = "avatar_labubu_mint.png";
            else if (avatarId == "collie") file = "avatar_collie.png";
            else if (avatarId == "husky") file = "avatar_husky.png";
            string full = Path.Combine(_rootDir, "assets", file);
            return File.Exists(full) ? full : Path.Combine(_rootDir, "assets", "Avatar.png");
        }

        public FloatingForm(string rootDir)
        {
            _rootDir = rootDir;
            _dataRootDir = ResolveDataRoot(rootDir);
            LoadInitialSettingsFromDisk();

            Text = "（土豆姐版）提示词翻译器";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            // 纯黑 + DwmExtendFrameIntoClientArea(-1) => 100% 透明背景，零毛刺抗锯齿！
            BackColor = Color.Black;

            _dpiScale = Win32Helper.QueryDpiScale(this);
            var wa = Screen.PrimaryScreen.WorkingArea;
            // 包含四周 22px 透明柔和外投影安全区（内部 796px 单行黄金比例）
            int initW = Math.Min((int)(840 * _dpiScale), wa.Width - 16);
            int initH = Math.Min((int)(192 * _dpiScale), wa.Height - 20);
            Size = new Size(Math.Max(380, initW), Math.Max(150, initH));
            Location = new Point(wa.Left + (wa.Width - Width) / 2, wa.Top + (int)(76 * _dpiScale));

            _webView = new WebView2();
            _webView.Dock = DockStyle.Fill;
            _webView.DefaultBackgroundColor = Color.Transparent;
            Controls.Add(_webView);

            Icon loadedIcon = TryLoadCustomIcon();
            if (loadedIcon != null) { Icon = loadedIcon; _ownsCustomIcon = true; }
            else { Icon = SystemIcons.Application; _ownsCustomIcon = false; }

            _settingsForm = new SettingsForm(
                Icon,
                () => _envTcs.Task,
                data =>
                {
                    ApplySyncedSettings(data);
                    SendToWeb("settings-updated", null);
                    _historyForm.PostAction("settings-updated", null);
                },
                EnsureBackendAsync,
                ExitAll
            );

            _historyForm = new HistoryForm(
                Icon,
                () => _envTcs.Task,
                src =>
                {
                    ExpandFromPet();
                    SendToWeb("rerun-source", src);
                },
                () => SendToWeb("history-updated", null)
            );

            var menu = new AppleDarkContextMenuStrip();
            Func<string, string, EventHandler, ToolStripMenuItem> makeItem = (text, tag, onClick) =>
            {
                var it = new ToolStripMenuItem(text)
                {
                    Tag = tag,
                    AutoSize = false,
                    Size = new Size(248, tag == "header" ? 22 : 32),
                    Enabled = tag != "header"
                };
                if (onClick != null) it.Click += onClick;
                return it;
            };

            menu.Items.Add(makeItem("窗口视图", "header", null));
            _expandMenu = makeItem("放大 · 展开主浮窗", "expand", (s, e) => ExpandFromPet());
            _shrinkMenu = makeItem("缩小 · 切换为桌面宠物", "shrink", (s, e) => SwitchToPet());
            _hideTrayMenu = makeItem("隐藏到系统托盘", "tray", (s, e) => HideToTray());
            menu.Items.Add(_expandMenu);
            menu.Items.Add(_shrinkMenu);
            menu.Items.Add(_hideTrayMenu);

            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(makeItem("快捷工作流", "header", null));
            menu.Items.Add(makeItem("中英实时语音听写\tAlt+V", "voice", (s, e) => { ExpandFromPet(); SendToWeb("toggle-voice", null); }));
            menu.Items.Add(makeItem("历史与数据洞察", "history", (s, e) => _historyForm.OpenAndActivate(TopMost)));
            menu.Items.Add(makeItem("打开偏好设置", "settings", (s, e) => _settingsForm.OpenAndActivate(TopMost)));
            menu.Items.Add(makeItem("检查软件更新", "update", (s, e) => _settingsForm.OpenAndActivate(TopMost, "open-update-panel")));

            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(makeItem("桌面行为", "header", null));
            _topMostMenu = makeItem("始终置顶", "toggle", (s, e) =>
            {
                bool next = !TopMost;
                TopMost = next;
                _petForm.TopMost = next;
                _settingsForm.TopMost = next;
                _historyForm.TopMost = next;
                _topMostMenu.Checked = next;
                PersistSettingPatchAsync("{\"alwaysOnTop\":" + (next ? "true" : "false") + "}");
            });
            _topMostMenu.Checked = TopMost;
            menu.Items.Add(_topMostMenu);

            _gameModeMenu = makeItem("游戏防误触（关热键）", "toggle", (s, e) =>
            {
                _gameMode = !_gameMode;
                _gameModeMenu.Checked = _gameMode;
                RefreshHotkeys();
                PersistSettingPatchAsync("{\"gameMode\":" + (_gameMode ? "true" : "false") + "}");
            });
            _gameModeMenu.Checked = _gameMode;
            menu.Items.Add(_gameModeMenu);

            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(makeItem("退出程序", "danger", (s, e) => ExitAll()));

            // 打开前动态同步「放大 / 桌面宠物 / 系统托盘」三态禁用与当前标记
            menu.Opening += (s, e) =>
            {
                bool isExpanded = Visible && !_petForm.Visible;
                bool isPet = !Visible && _petForm.Visible;
                bool isHiddenTray = !Visible && !_petForm.Visible;
                _expandMenu.Enabled = !isExpanded;
                _expandMenu.Text = isExpanded ? "放大 · 展开主浮窗\t当前" : "放大 · 展开主浮窗";
                _shrinkMenu.Enabled = !isPet;
                _shrinkMenu.Text = isPet ? "缩小 · 切换为桌面宠物\t当前" : "缩小 · 切换为桌面宠物";
                _hideTrayMenu.Enabled = !isHiddenTray;
                _hideTrayMenu.Text = isHiddenTray ? "隐藏到系统托盘\t当前" : "隐藏到系统托盘";
                _topMostMenu.Checked = TopMost;
                _gameModeMenu.Checked = _gameMode;
            };

            _sharedMenu = menu;
            _sharedMenu.SetLightTheme(_skin == "daylight");
            _trayIcon = new NotifyIcon();
            _trayIcon.Text = "（土豆姐版）提示词翻译器 v6.1";
            _trayIcon.Icon = Icon;
            _trayIcon.Visible = true;
            _trayIcon.DoubleClick += (s, e) => ToggleVisibility();
            _trayIcon.ContextMenuStrip = _sharedMenu;

            _petForm = new PotatoPetForm(ResolveAvatarPath(_avatar), _sharedMenu);
            _petForm.TopMost = TopMost;
            _petForm.SetReduceMotion(_reduceMotion);
            _petForm.ClickedOpen += () => ExpandFromPet();
            _petForm.DoubleClickedVoice += () => { ExpandFromPet(); SendToWeb("toggle-voice", null); };

            SystemEvents.DisplaySettingsChanged += OnDisplaySettingsChanged;
            StartSingleInstanceWakeListener();

            _blurPetTimer = new System.Windows.Forms.Timer { Interval = 180 };
            _blurPetTimer.Tick += (s, e) =>
            {
                _blurPetTimer.Stop();
                if (!_cleanedUp && _autoPetOnBlur && Visible && Form.ActiveForm == null && !_sharedMenu.Visible && !_settingsForm.Visible && !_historyForm.Visible)
                {
                    SwitchToPet();
                }
            };

            Load += OnFormLoad;
            VisibleChanged += (s, e) => SyncMainHostVisibility();
            Deactivate += (s, e) =>
            {
                try { Win32Helper.ReleaseCapture(); } catch { }
                if (_autoPetOnBlur && Visible && !_cleanedUp)
                {
                    _blurPetTimer.Stop();
                    _blurPetTimer.Start();
                }
            };

            _watchdogTimer = new System.Windows.Forms.Timer { Interval = 5000 };
            _watchdogTimer.Tick += (s, e) => EnsureBackendAsync();
            _watchdogTimer.Start();

            FormClosing += OnFormClosing;
        }

        private void LoadInitialSettingsFromDisk()
        {
            TopMost = true;
            try
            {
                string cfgPath = Path.Combine(_dataRootDir, "data", "settings.json");
                if (!File.Exists(cfgPath)) return;
                string raw = File.ReadAllText(cfgPath, Encoding.UTF8);
                var data = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(raw);
                if (data == null) return;
                if (data.ContainsKey("alwaysOnTop")) TopMost = Convert.ToBoolean(data["alwaysOnTop"]);
                if (data.ContainsKey("autoPetOnBlur")) _autoPetOnBlur = Convert.ToBoolean(data["autoPetOnBlur"]);
                if (data.ContainsKey("gameMode")) _gameMode = Convert.ToBoolean(data["gameMode"]);
                if (data.ContainsKey("reduceMotion")) _reduceMotion = Convert.ToBoolean(data["reduceMotion"]);
                if (data.ContainsKey("skin"))
                {
                    string sv = Convert.ToString(data["skin"]);
                    if (!string.IsNullOrWhiteSpace(sv)) _skin = sv;
                }
                if (data.ContainsKey("avatar"))
                {
                    string av = Convert.ToString(data["avatar"]);
                    if (!string.IsNullOrWhiteSpace(av)) _avatar = av;
                }
                if (data.ContainsKey("hotkeyToggle")) _hotkeyToggle = Convert.ToString(data["hotkeyToggle"]);
                if (data.ContainsKey("hotkeyVoice")) _hotkeyVoice = Convert.ToString(data["hotkeyVoice"]);
            }
            catch { }
        }

        private Icon TryLoadCustomIcon()
        {
            try
            {
                string ico = Path.Combine(_rootDir, "assets", "app.ico");
                if (File.Exists(ico))
                {
                    using (var ms = new MemoryStream(File.ReadAllBytes(ico)))
                    {
                        return new Icon(ms);
                    }
                }
            }
            catch { }
            return null;
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            _dpiScale = Win32Helper.QueryDpiScale(this);
            Win32Helper.EnableAntiAliasedTransparentFrame(this);
        }

        private async void OnFormLoad(object sender, EventArgs e)
        {
            try
            {
                RefreshHotkeys();
                await Task.Run(() => StartBackendIfNeeded());

                string userDataDir = string.Equals(_dataRootDir, _rootDir, StringComparison.OrdinalIgnoreCase)
                    ? Path.Combine(_rootDir, "runtime", "webview2_data")
                    : Path.Combine(_dataRootDir, "webview2_data");
                Directory.CreateDirectory(userDataDir);
                var env = await CoreWebView2Environment.CreateAsync(null, userDataDir);
                _envTcs.TrySetResult(env);
                await _webView.EnsureCoreWebView2Async(env);
                _webView.DefaultBackgroundColor = Color.Transparent;

                _webView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
                _webView.CoreWebView2.Settings.AreDevToolsEnabled = false;
                _webView.CoreWebView2.Settings.IsStatusBarEnabled = false;
                _webView.CoreWebView2.WebMessageReceived += OnWebMessage;
                _webView.CoreWebView2.ProcessFailed += (s, args) =>
                {
                    if (args.ProcessFailedKind == CoreWebView2ProcessFailedKind.GpuProcessExited)
                    {
                        if (++_gpuFailCount > 2) return;
                    }
                    Task.Delay(1800).ContinueWith(_ =>
                    {
                        Win32Helper.SafeBeginInvoke(this, () => { if (!_reallyExiting && _webView.CoreWebView2 != null) _webView.CoreWebView2.Reload(); });
                    });
                };
                _webView.CoreWebView2.NavigationCompleted += (s, args) =>
                {
                    if (args.IsSuccess)
                    {
                        _navFailCount = 0;
                    }
                    else if (!IsDisposed && !_reallyExiting && _navFailCount < 5)
                    {
                        EnsureBackendAsync();
                        int backoff = Math.Min(12000, 1200 * (1 << Math.Min(3, _navFailCount++)));
                        Task.Delay(backoff).ContinueWith(_ =>
                        {
                            Win32Helper.SafeBeginInvoke(this, () => { if (!_reallyExiting && _webView.CoreWebView2 != null) _webView.CoreWebView2.Navigate("http://127.0.0.1:18765/?host=1"); });
                        });
                    }
                };
                _webView.CoreWebView2.NewWindowRequested += (s, args) =>
                {
                    args.Handled = true;
                    Win32Helper.OpenExternalHttpOnly(args.Uri);
                };
                _webView.CoreWebView2.PermissionRequested += (s, args) =>
                {
                    if (args.Uri != null && args.Uri.StartsWith("http://127.0.0.1:18765/", StringComparison.OrdinalIgnoreCase) &&
                        (args.PermissionKind == CoreWebView2PermissionKind.Microphone ||
                         args.PermissionKind == CoreWebView2PermissionKind.ClipboardRead))
                    {
                        args.State = CoreWebView2PermissionState.Allow;
                    }
                };

                _webView.CoreWebView2.Navigate("http://127.0.0.1:18765/?host=1");
            }
            catch (Exception ex)
            {
                _envTcs.TrySetException(ex);
                MessageBox.Show("初始化桌面浮窗失败（请确认系统已安装 WebView2 运行时）：\n" + ex.Message,
                    "（土豆姐版）提示词翻译器", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }

        private void EnsureBackendAsync()
        {
            if (_reallyExiting) return;
            ThreadPool.QueueUserWorkItem(_ => StartBackendIfNeeded());
        }

        private void StartBackendIfNeeded()
        {
            lock (_backendLock)
            {
                if (_reallyExiting || IsPortOpen(18765)) return;
                if (_backendProc != null)
                {
                    try
                    {
                        if (!_backendProc.HasExited) return;
                    }
                    catch { }
                    try { _backendProc.Dispose(); } catch { }
                    _backendProc = null;
                }
                string pyExe = Path.Combine(_rootDir, "runtime", "python", "pythonw.exe");
                if (!File.Exists(pyExe)) pyExe = Path.Combine(_rootDir, "runtime", "python", "python.exe");
                string script = Path.Combine(_rootDir, "backend.py");
                if (!File.Exists(pyExe) || !File.Exists(script)) return;

                string dataDirArg = Path.Combine(_dataRootDir, "data");
                var psi = new ProcessStartInfo
                {
                    FileName = pyExe,
                    Arguments = "-B \"" + script + "\" --port 18765 --data-dir \"" + dataDirArg + "\"",
                    WorkingDirectory = _rootDir,
                    UseShellExecute = false,
                    CreateNoWindow = true
                };
                psi.EnvironmentVariables["PYTHONDONTWRITEBYTECODE"] = "1";
                try
                {
                    _backendProc = Process.Start(psi);
                }
                catch
                {
                    return;
                }

                for (int i = 0; i < 40; i++)
                {
                    if (_reallyExiting || IsPortOpen(18765)) break;
                    Thread.Sleep(100);
                }
            }
        }

        private void OnDisplaySettingsChanged(object sender, EventArgs e)
        {
            try
            {
                BeginInvoke((MethodInvoker)(() =>
                {
                    Win32Helper.EnsureOnVisibleScreen(this);
                    Win32Helper.EnsureOnVisibleScreen(_petForm);
                    Win32Helper.EnsureOnVisibleScreen(_settingsForm);
                    Win32Helper.EnsureOnVisibleScreen(_historyForm);
                }));
            }
            catch { }
        }

        private void StartSingleInstanceWakeListener()
        {
            try
            {
                _wakeEvent = new EventWaitHandle(false, EventResetMode.AutoReset, "Local\\PromptMythmakerWinWakeEvent");
                _wakeListenerThread = new Thread(() =>
                {
                    while (!_reallyExiting && !_cleanedUp)
                    {
                        try
                        {
                            if (_wakeEvent.WaitOne(1000))
                            {
                                if (_reallyExiting || _cleanedUp) break;
                                BeginInvoke((MethodInvoker)(() => ExpandFromPet()));
                            }
                        }
                        catch { break; }
                    }
                }) { IsBackground = true };
                _wakeListenerThread.Start();
            }
            catch { }
        }

        private static bool IsPortOpen(int port)
        {
            try
            {
                using (var sock = new System.Net.Sockets.Socket(System.Net.Sockets.AddressFamily.InterNetwork, System.Net.Sockets.SocketType.Stream, System.Net.Sockets.ProtocolType.Tcp))
                {
                    var res = sock.BeginConnect("127.0.0.1", port, null, null);
                    using (var wh = res.AsyncWaitHandle)
                    {
                        bool ok = wh.WaitOne(120);
                        if (ok && sock.Connected)
                        {
                            try { sock.EndConnect(res); } catch { }
                            return true;
                        }
                    }
                    try { sock.Close(); } catch { }
                }
            }
            catch { }
            return false;
        }

        private void SyncMainHostVisibility()
        {
            bool vis = Visible && WindowState != FormWindowState.Minimized;
            if (vis == _lastHostVis) return;
            _lastHostVis = vis;
            SendToWeb("host-visible", vis);
        }

        private void PersistSettingPatchAsync(string jsonBody)
        {
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:18765/api/settings");
                    req.Method = "POST";
                    req.ContentType = "application/json; charset=utf-8";
                    req.Timeout = 2000;
                    byte[] bytes = Encoding.UTF8.GetBytes(jsonBody);
                    using (var st = req.GetRequestStream()) st.Write(bytes, 0, bytes.Length);
                    using (var resp = req.GetResponse()) { }
                    BeginInvoke((MethodInvoker)(() =>
                    {
                        SendToWeb("settings-updated", null);
                        _settingsForm.PostAction("refresh-settings", null);
                        _historyForm.PostAction("settings-updated", null);
                        _historyForm.PostAction("refresh-history", null);
                    }));
                }
                catch { }
            });
        }

        private void SwitchToPet()
        {
            try { Win32Helper.ReleaseCapture(); } catch { }
            if (_webView != null && !_webView.IsDisposed) _webView.Visible = false;
            Hide();
            Win32Helper.ScheduleSuspendWebView(_webView, this, 1800);
            _petForm.TopMost = TopMost;
            Win32Helper.EnsureOnVisibleScreen(_petForm);
            _petForm.Show();
            _petForm.RenderPetFrame();
        }

        private void HideToTray()
        {
            try { Win32Helper.ReleaseCapture(); } catch { }
            if (_webView != null && !_webView.IsDisposed) _webView.Visible = false;
            Hide();
            Win32Helper.ScheduleSuspendWebView(_webView, this, 1800);
            _petForm.Hide();
        }

        private void ExpandFromPet()
        {
            _petForm.Hide();
            if (_webView != null && !_webView.IsDisposed) _webView.Visible = true;
            Win32Helper.EnsureOnVisibleScreen(this);
            Show();
            WindowState = FormWindowState.Normal;
            Activate();
            SendToWeb("focus-input", null);
        }

        private void ToggleVisibility()
        {
            // 放大态优先变为桌面宠物；桌宠态展开主浮窗；若曾藏入托盘，双击/呼出先恢复为桌面宠物（也可随时右键直达主窗）
            if (Visible) SwitchToPet();
            else if (_petForm.Visible) ExpandFromPet();
            else SwitchToPet();
        }

        private void ApplySyncedSettings(Dictionary<string, object> data)
        {
            if (data == null) return;
            if (data.ContainsKey("alwaysOnTop"))
            {
                TopMost = Convert.ToBoolean(data["alwaysOnTop"]);
                _petForm.TopMost = TopMost;
                _settingsForm.TopMost = TopMost;
                _historyForm.TopMost = TopMost;
                _topMostMenu.Checked = TopMost;
            }
            if (data.ContainsKey("autoPetOnBlur"))
                _autoPetOnBlur = Convert.ToBoolean(data["autoPetOnBlur"]);
            if (data.ContainsKey("reduceMotion"))
            {
                _reduceMotion = Convert.ToBoolean(data["reduceMotion"]);
                _petForm.SetReduceMotion(_reduceMotion);
            }
            if (data.ContainsKey("skin"))
            {
                string sv = Convert.ToString(data["skin"]);
                if (!string.IsNullOrWhiteSpace(sv))
                {
                    _skin = sv;
                    _sharedMenu.SetLightTheme(_skin == "daylight");
                }
            }
            if (data.ContainsKey("avatar"))
            {
                string av = Convert.ToString(data["avatar"]);
                if (!string.IsNullOrWhiteSpace(av))
                {
                    _avatar = av;
                    _petForm.SetAvatar(ResolveAvatarPath(_avatar));
                }
            }
            if (data.ContainsKey("gameMode"))
            {
                _gameMode = Convert.ToBoolean(data["gameMode"]);
                _gameModeMenu.Checked = _gameMode;
            }
            if (data.ContainsKey("hotkeyToggle"))
                _hotkeyToggle = Convert.ToString(data["hotkeyToggle"]);
            if (data.ContainsKey("hotkeyVoice"))
                _hotkeyVoice = Convert.ToString(data["hotkeyVoice"]);
            RefreshHotkeys();
        }

        private void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                string raw = e.TryGetWebMessageAsString();
                var ser = new JavaScriptSerializer();
                var data = ser.Deserialize<Dictionary<string, object>>(raw);
                if (data == null || !data.ContainsKey("action")) return;
                string action = Convert.ToString(data["action"]);

                Win32Helper.SafeBeginInvoke(this, () =>
                {
                    if (action == "drag")
                    {
                        Win32Helper.BeginSafeDrag(this);
                    }
                    else if (action == "to-pet")
                    {
                        SwitchToPet();
                    }
                    else if (action == "open-settings-window")
                    {
                        _settingsForm.OpenAndActivate(TopMost);
                    }
                    else if (action == "open-update-check")
                    {
                        _settingsForm.OpenAndActivate(TopMost, "open-update-panel");
                    }
                    else if (action == "exit-for-update")
                    {
                        ExitAll();
                    }
                    else if (action == "open-history-window")
                    {
                        _historyForm.OpenAndActivate(TopMost);
                    }
                    else if (action == "history-changed")
                    {
                        _historyForm.PostAction("refresh-history", null);
                    }
                    else if (action == "recording-state")
                    {
                        bool rec = data.ContainsKey("recording") && Convert.ToBoolean(data["recording"]);
                        _petForm.SetRecording(rec);
                    }
                    else if (action == "ensure-backend")
                    {
                        EnsureBackendAsync();
                    }
                    else if (action == "hide")
                    {
                        // 放大版主浮窗点右上角关闭按钮时，优先收起为桌面宠物形式而非直接消失在托盘
                        SwitchToPet();
                    }
                    else if (action == "hide-to-tray")
                    {
                        HideToTray();
                    }
                    else if (action == "resize")
                    {
                        if (!Visible || WindowState == FormWindowState.Minimized) return;
                        var wa = Screen.FromControl(this).WorkingArea;
                        int maxW = Math.Min((int)(1020 * _dpiScale), wa.Width - 16);
                        int maxH = Math.Min((int)(860 * _dpiScale), wa.Height - 20);
                        int reqW = data.ContainsKey("width") ? (int)(Convert.ToDouble(data["width"]) * _dpiScale) : Width;
                        int reqH = data.ContainsKey("height") ? (int)(Convert.ToDouble(data["height"]) * _dpiScale) : Height;
                        int targetW = Math.Max((int)(380 * _dpiScale), Math.Min(maxW, reqW));
                        int targetH = Math.Max((int)(148 * _dpiScale), Math.Min(maxH, reqH));
                        if (Math.Abs(Width - targetW) > 2 || Math.Abs(Height - targetH) > 2)
                        {
                            int nx = Math.Min(Math.Max(wa.Left + 4, Left), wa.Right - targetW - 4);
                            int ny = Math.Min(Math.Max(wa.Top + 4, Top), wa.Bottom - targetH - 4);
                            Win32Helper.SetWindowPos(Handle, IntPtr.Zero, nx, ny, targetW, targetH, Win32Helper.SWP_NOZORDER | Win32Helper.SWP_NOACTIVATE);
                        }
                    }
                    else if (action == "sync-settings")
                    {
                        ApplySyncedSettings(data);
                    }
                    else if (action == "main-settings-changed")
                    {
                        ApplySyncedSettings(data);
                        _settingsForm.PostAction("refresh-settings", null);
                        _historyForm.PostAction("settings-updated", null);
                        _historyForm.PostAction("refresh-history", null);
                    }
                });
            }
            catch { }
        }

        private void SendToWeb(string action, object value)
        {
            try
            {
                if (_webView.CoreWebView2 == null) return;
                var obj = new Dictionary<string, object> { { "action", action } };
                if (value != null) obj["value"] = value;
                _webView.CoreWebView2.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(obj));
            }
            catch { }
        }

        private void RefreshHotkeys()
        {
            if (!IsHandleCreated) return;
            UnregisterHotKey(Handle, HOTKEY_TOGGLE);
            UnregisterHotKey(Handle, HOTKEY_VOICE);
            if (_gameMode) return;
            var conflicts = new List<string>();
            if (!RegisterCombo(HOTKEY_TOGGLE, _hotkeyToggle)) conflicts.Add(_hotkeyToggle);
            if (!RegisterCombo(HOTKEY_VOICE, _hotkeyVoice)) conflicts.Add(_hotkeyVoice);
            if (conflicts.Count > 0)
            {
                SendToWeb("hotkey-conflict", "全局快捷键已被其他程序占用：" + string.Join(" / ", conflicts) + "，可在独立偏好设置中更换。");
            }
        }

        private bool RegisterCombo(int id, string combo)
        {
            if (string.IsNullOrWhiteSpace(combo) || combo.Equals("None", StringComparison.OrdinalIgnoreCase)) return true;
            uint mods = MOD_NOREPEAT;
            uint vk = 0;
            foreach (var partRaw in combo.Split('+'))
            {
                string part = partRaw.Trim().ToUpperInvariant();
                if (part == "ALT") mods |= MOD_ALT;
                else if (part == "CTRL" || part == "CONTROL") mods |= MOD_CONTROL;
                else if (part == "SHIFT") mods |= MOD_SHIFT;
                else if (part == "SPACE") vk = 0x20;
                else if (part.Length == 1 && part[0] >= 'A' && part[0] <= 'Z') vk = (uint)part[0];
            }
            if (vk == 0) return true;
            return RegisterHotKey(Handle, id, mods, vk);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == Win32Helper.WM_HOTKEY)
            {
                int id = m.WParam.ToInt32();
                if (id == HOTKEY_TOGGLE) { ToggleVisibility(); return; }
                if (id == HOTKEY_VOICE) { ExpandFromPet(); SendToWeb("toggle-voice", null); return; }
            }
            else if (m.Msg == Win32Helper.WM_DPICHANGED)
            {
                int newDpi = m.WParam.ToInt32() & 0xFFFF;
                if (newDpi >= 72) _dpiScale = newDpi / 96.0;
                Win32Helper.EnableAntiAliasedTransparentFrame(this);
            }
            base.WndProc(ref m);
        }

        private void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            if (!_reallyExiting && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                SwitchToPet();
                return;
            }
            Cleanup();
        }

        private void ExitAll()
        {
            _reallyExiting = true;
            Cleanup();
            Application.Exit();
        }

        private void TryGracefulShutdownBackend()
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:18765/api/shutdown");
                req.Method = "POST";
                req.ContentLength = 0;
                req.Timeout = 600;
                using (var resp = req.GetResponse()) { }
            }
            catch { }
        }

        private void KillOrphanAppBackends()
        {
            try
            {
                string targetRoot = _rootDir.TrimEnd('\\') + "\\";
                foreach (string pname in new[] { "pythonw", "python" })
                {
                    foreach (var p in Process.GetProcessesByName(pname))
                    {
                        try
                        {
                            string exePath = p.MainModule != null ? p.MainModule.FileName : "";
                            if (!string.IsNullOrEmpty(exePath) && exePath.StartsWith(targetRoot, StringComparison.OrdinalIgnoreCase))
                            {
                                p.Kill();
                                p.WaitForExit(1500);
                            }
                        }
                        catch { }
                        finally { try { p.Dispose(); } catch { } }
                    }
                }
            }
            catch { }
        }

        private void Cleanup()
        {
            if (_cleanedUp) return;
            _cleanedUp = true;
            _reallyExiting = true;
            try { SystemEvents.DisplaySettingsChanged -= OnDisplaySettingsChanged; } catch { }
            try { if (_wakeEvent != null) { _wakeEvent.Set(); _wakeEvent.Dispose(); _wakeEvent = null; } } catch { }
            try
            {
                if (IsHandleCreated)
                {
                    UnregisterHotKey(Handle, HOTKEY_TOGGLE);
                    UnregisterHotKey(Handle, HOTKEY_VOICE);
                }
            }
            catch { }
            try { _watchdogTimer.Stop(); _watchdogTimer.Dispose(); } catch { }
            try { _blurPetTimer.Stop(); _blurPetTimer.Dispose(); } catch { }
            try { _settingsForm.ForceClose(); } catch { }
            try { _historyForm.ForceClose(); } catch { }
            try { _petForm.Hide(); _petForm.Dispose(); } catch { }
            try { if (_webView != null && !_webView.IsDisposed) _webView.Dispose(); } catch { }
            try
            {
                _trayIcon.Visible = false;
                _trayIcon.ContextMenuStrip = null;
                _trayIcon.Dispose();
            }
            catch { }
            try { _sharedMenu.Dispose(); } catch { }
            lock (_backendLock)
            {
                TryGracefulShutdownBackend();
                try
                {
                    if (_backendProc != null)
                    {
                        if (!_backendProc.HasExited && !_backendProc.WaitForExit(2000))
                        {
                            _backendProc.Kill();
                        }
                        _backendProc.Dispose();
                        _backendProc = null;
                    }
                }
                catch { }
                KillOrphanAppBackends();
            }
            try
            {
                if (_ownsCustomIcon && Icon != null) Icon.Dispose();
            }
            catch { }
        }
    }

    public static class Program
    {
        [STAThread]
        public static void Main()
        {
            bool createdNew;
            using (var mutex = new Mutex(true, "Local\\PromptMythmakerWinSingleInstanceV60", out createdNew))
            {
                if (!createdNew)
                {
                    try
                    {
                        using (var wake = EventWaitHandle.OpenExisting("Local\\PromptMythmakerWinWakeEvent"))
                        {
                            wake.Set();
                        }
                    }
                    catch { }
                    return;
                }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new FloatingForm(AppDomain.CurrentDomain.BaseDirectory));
            }
        }
    }
}
