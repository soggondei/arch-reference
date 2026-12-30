# LV LAB DWG 연결

Windows에서 ZYXCAD와 같은 사용자 권한으로 실행하는 읽기 전용 .NET Framework 4.8 앱이다. 로그인 중인 사용자가 연 DWG만 조회한다. 파일을 열거나 저장하지 않고, 도면 명령을 실행하지 않는다. 사이트에서 보낸 경로나 실행 파일명도 받지 않는다.

## 빌드와 설치

Windows에서 이 폴더를 열고 다음 명령으로 x64 GUI 실행 파일을 만든다. 저장소에는 원본 코드만 관리한다.

```powershell
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /platform:x64 /codepage:65001 /warnaserror /optimize+ /reference:System.dll,System.Core.dll,Microsoft.CSharp.dll,System.Web.Extensions.dll,System.Drawing.dll,System.Windows.Forms.dll /out:LvLabDwg.exe DwgDesktop.cs CadReader.cs CadServer.cs
```

앱이 실행 중이라면 창에서 앱 종료를 누른 후 동일 PC의 LV LAB 연결 프로그램 폴더에 LvLabDwg.exe와 start-pc.ps1을 설치한다. paired-browser 파일은 해당 PC에서만 유지한다. 파일을 다른 PC로 옮기거나 공유하지 않는다. 수동으로 앱을 실행하면 최근 연결 기록을 확인할 수 있다. 기존 로그인 바로가기는 앱을 알림 영역에 시작한다.

## 연결과 검토

* 회사 사이트의 도면 검토 화면은 127.0.0.1의 43878 포트에서 전용 앱과 통신한다. 기존 지침서와 추가 공고 기능의 포트는 유지된다. 별도 CAD 스크립트 실행 설정은 필요 없다.
* 사이트에서 열린 DWG 불러오기를 누른 뒤 도면과 모형 공간 전체 또는 선택한 객체만 지정한다. 모형의 최상위 객체만 읽으며 배치 공간, 블록 내부와 외부 참조는 제외한다.
* 원면적은 CAD의 Area 값이다. 위치 범위는 화면 탐색용이다. 도형별 면적을 합산하려면 실제 길이 단위와 산정 범위, 서로 겹치는 경계와 공제 항목을 확인한다. 축척과 용도가 확인되지 않은 값은 연면적으로 확정하지 않는다.
* CAD가 사용 중이면 명령 또는 대화상자를 마친 후 다시 요청한다. 대형 도면은 모형 탭에서 일부 객체만 선택해 읽는다. 요청이 진행되는 동안 도면을 수정하지 않는다.
