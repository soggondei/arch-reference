using System;
using System.IO;
using System.Drawing;
using System.Windows.Forms;
using System.Threading;
using System.Reflection;

[assembly: AssemblyTitle("LV LAB DWG 연결")]
[assembly: AssemblyDescription("ZYXCAD drawing review and plan copy connector for LV LAB")]
[assembly: AssemblyVersion("1.1.0.0")]

namespace LvLab {
    // A graphical, per-user connector. Source documents are never saved.
    internal sealed class DwgDesktop : Form {
        readonly bool quiet;
        readonly Label state = new Label();
        readonly ListBox activity = new ListBox();
        readonly Button toggle = new Button();
        readonly NotifyIcon tray = new NotifyIcon();
        readonly Color teal = Color.FromArgb(11,103,90);
        readonly Color dark = Color.FromArgb(27,54,60);
        CadServer server;

        [STAThread]
        static void Main(string[] args) {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            bool owner;
            using (var unique=new Mutex(true, @"Local\LvLab.DwgDesktop.43878",out owner)) {
                if(!owner) {
                    using (var open = new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\LvLab.DwgDesktop.Show")) {
                        if (args.Length==0) open.Set();
                    }
                    return;
                }
                using(var open=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\LvLab.DwgDesktop.Show"))
                using(var window=new DwgDesktop(args.Length==1 && args[0]=="--tray"))
                using(var timer=new System.Windows.Forms.Timer {Interval=500}) {
                    timer.Tick+=delegate { if(open.WaitOne(0)) window.Restore(); };
                    timer.Start();
                    Application.Run(window);
                }
            }
        }
        DwgDesktop(bool trayOnly) {
            quiet=trayOnly;
            Text="LV LAB DWG 연결";
            StartPosition=FormStartPosition.CenterScreen;
            AutoScaleMode=AutoScaleMode.Dpi;
            AutoScaleDimensions=new SizeF(96,96);
            FormBorderStyle=FormBorderStyle.FixedSingle;
            MaximizeBox=false;
            ClientSize=new Size(550,396);
            Font=new Font("Malgun Gothic",10f);
            BackColor=Color.White;
            ForeColor=dark;
            TitleLabel("LV LAB     /     ZYXCAD",22,18,230,26,10,teal);
            TitleLabel("DWG 도면 검토와 평면 사본",22,51,490,43,19,dark);
            state.SetBounds(278,21,248,28);
            state.TextAlign=ContentAlignment.TopRight;
            state.Font=new Font(Font,FontStyle.Bold);
            Controls.Add(state);
            var guide = new Label {
                Text="ZYXCAD에서 도면을 열고 회사 사이트에서 검토하세요. 원본은 유지합니다.\r\n06-3~06-8 한글 표기 사본은 문서\\Codex\\LV-LAB-DWG 폴더에 저장됩니다.",
                ForeColor=Color.FromArgb(69,88,85)
            };
            guide.SetBounds(24,104,506,50);
            Controls.Add(guide);
            TitleLabel("연결 기록",22,166,190,26,10,teal);
            activity.SetBounds(24,196,502,117);
            activity.Font=new Font("Malgun Gothic",9.3f);
            activity.BackColor=Color.FromArgb(242,248,246);
            activity.BorderStyle=BorderStyle.None;
            activity.IntegralHeight=false;
            activity.AccessibleName="최근 연결 기록";
            activity.ForeColor=dark;
            Controls.Add(activity);
            var exit=ActionButton("앱 종료",24,92);
            exit.Click+=delegate {Close();};
            toggle=ActionButton("연결 시작",254,104);
            toggle.Click+=delegate {if(server==null)StartServer();else if(!Saving())StopServer();};
            var hide=ActionButton("알림 영역으로",368,158);
            hide.BackColor=teal;
            hide.ForeColor=Color.White;
            hide.FlatAppearance.BorderColor=teal;
            hide.Click+=delegate {Hide();};
            tray.Text=Text;
            tray.Icon=SystemIcons.Application;
            tray.DoubleClick+=delegate {Restore();};
            tray.ContextMenuStrip=new ContextMenuStrip();
            tray.ContextMenuStrip.Items.Add("연결 기록 열기",null,delegate {Restore();});
            tray.ContextMenuStrip.Items.Add("앱 종료",null,delegate {Close();});
            if(quiet) { ShowInTaskbar=false; Opacity=0; }
        }
        void TitleLabel(string text,int x,int y,int w,int h,float size,Color color) {
            var label=new Label {Text=text,Font=new Font("Malgun Gothic",size,FontStyle.Bold),ForeColor=color};
            label.SetBounds(x,y,w,h);
            Controls.Add(label);
        }
        Button ActionButton(string text,int x,int w) {
            var button=new Button {Text=text,FlatStyle=FlatStyle.Flat,BackColor=Color.White,ForeColor=teal};
            button.FlatAppearance.BorderColor=Color.FromArgb(180,205,199);
            button.SetBounds(x,337,w,38);
            Controls.Add(button);
            return button;
        }
        protected override void OnShown(EventArgs e) {
            base.OnShown(e);
            tray.Visible=true;
            StartServer();
            if(quiet && server!=null) Hide(); else Restore();
        }
        void Restore() {
            ShowInTaskbar=true;
            Opacity=1;
            Show();
            WindowState=FormWindowState.Normal;
            Activate();
        }
        void Log(string text) {
            if(!IsHandleCreated || IsDisposed) return;
            if (InvokeRequired) {
                try {BeginInvoke(new Action<string>(Log), text);} catch(InvalidOperationException) {}
                return;
            }
            activity.Items.Insert(0,"  "+DateTime.Now.ToString("HH:mm:ss")+"    "+text);
            if(activity.Items.Count>50)activity.Items.RemoveAt(50);
            activity.TopIndex=0;
        }
        void StartServer() {
            try {
                var pair=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"paired-browser");
                server=new CadServer(pair,Log);
                server.Start();
                state.Text="사이트 연결 대기 중";
                state.ForeColor=teal;
                toggle.Text="연결 중지";
                Log("도면 검토에서 ‘열린 DWG 불러오기’를 누르세요.");
            } catch(Exception) {
                StopServer();
                state.Text="연결 시작 실패";
                state.ForeColor=Color.Firebrick;
                Log("기존 연결 앱이 실행 중인지 확인하세요.");
            }
        }
        void StopServer() {
            if(server!=null){server.Dispose();server=null;}
            state.Text="연결 중지됨";
            state.ForeColor=Color.DimGray;
            toggle.Text="연결 시작";
            Log("이 PC에서 새 도면 요청을 받지 않습니다.");
        }
        bool Saving() {
            if(!CadServer.Writing) return false;
            Log("DWG 사본 저장을 마친 후 연결을 중지하세요.");
            return true;
        }
        protected override void OnFormClosing(FormClosingEventArgs e) {
            if(e.CloseReason==CloseReason.UserClosing && Saving()) {
                e.Cancel=true;
                Restore();
            }
            base.OnFormClosing(e);
        }
        protected override void OnFormClosed(FormClosedEventArgs e) {
            StopServer();
            tray.Visible=false;
            tray.Dispose();
            base.OnFormClosed(e);
        }
    }
}
