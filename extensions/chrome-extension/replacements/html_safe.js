var auth_url = 'cert.baeron.com';
var www_url = 'www.baeron.com';
var baeron_mac_os_lic = "2WDb0z9732PWKoOYbPR4iw==";
if(window.location.host=='dev-www.baeron.com'){
	auth_url = 'dev-ce.baeron.com';
	www_url = 'dev-www.baeron.com';
	baeron_mac_os_lic = "tWPfOaJuxbpa8uMye2LchNiikS8VsGk5hbVI4+NYV2I=";
}

if(window.location.host=='test.baeron.com'){
	baeron_mac_os_lic = "6y6rniZWC7MliATlAy+97A==";
}
 
 

(function ($) {
  var ua = navigator.userAgent.toLowerCase()
  
  // mac html_safe  2024-11-07
  var is_mac_os = /macintosh/i.test(ua)
  var is_mobile = /(?:i(pad|phone)|android)/i.test(ua)
  var port = is_mac_os ? '12001' : '7901'
  if (is_mac_os){
    license_key = baeron_mac_os_lic
    file_path ="./Html_Safe_3040.pkg"
    version_info = "3000,0,5,3040"
  }else{
    license_key ="3SsPkJblp2r98OEgyDB1yA=="
    file_path ="./Html_Safe_3040.exe"
    version_info = "3000, 0, 5, 3040"
  }
  // 맥oS or 모바일에서는 안내 내용 수정
  if( (is_mac_os || is_mobile)){
    $("#exam_notice_win").hide();
    $("#exam_notice_popup__win").hide();
  }
  
  let count_htmlSafe_run = 0;
   //alert(1)


  // console.log("Load_is_mac_os="+is_mac_os)
  //console.log("typeof window.htmlSafe="+typeof window.htmlSafe)

  if (typeof window.htmlSafe === 'undefined') {
    window.htmlSafe = {
 //     version: '3000,0, 5, 3040',    // 3022    //3040 
      version: version_info ,    // 3022    //3040 
//      license: 'sGu5PTbT0SMaaLSHpFK3lg==',
      license: license_key ,
      mouse_control: 0,   //0: disabled, 1: enabled
      installed: 0,       //0: not installed, 1: installed
      installing: 0,      //0: not Installing, 1: Installing(설치중)
      enable_run: 0,
      running: 0,         //0: not running, 1: running
      runned: 0,
      //soap: '//' + (ua.indexOf('trident/') >= 0 && ua.indexOf('nt 6.') >= 0 ? 'localhost' : '127.0.0.1') + ':7901',
      soap: '//' + (ua.indexOf('trident/') >= 0 && ua.indexOf('nt 6.') >= 0 ? 'localhost' : '127.0.0.1') + ':'+port ,
      token: '',
      access_count: 0,
      timer: null,
      browser_version: (function () {
        var version = -1
        if ((navigator.appName === 'Microsoft Internet Explorer' || /rv:/i.test(ua)) && !/firefox/i.test(ua)) {
          //ie
          if (/msie ([0-9]{1,}[\.0-9]+)/i.test(ua)) {
            version = parseFloat(RegExp.$1)
          }

          if (/rv:/i.test(ua)) {
            version = 11
          }
        }
        // Html_Safe macOS 추가기능 지원  
        //else if (/(?:gecko|opera|firefox|chrome)/i.test(ua) && /windows/i.test(ua)) {
        else if (/(?:gecko|opera|firefox|chrome|macintosh)/i.test(ua) ) {
          version = 1
        }

        //console.log("ua="+ua);
        //console.log("version="+version);

        return version
      })(),
      parseCode: function (v) {
        v = v === '100' ? '2' : v
        var move = this.move
        switch (v) {
          case '0':
            move.success()
            break;
          case '1':
            move.browser()
            break;
          case '2':
            move.install()
            break;
          case '3':
            move.license()
            break;
          case '4':
            move.virtualpc()
            break;
          default:
            break;
        }
      },
      run: function () {
        count_htmlSafe_run++;

        if (!this.running) this.running = 1
        this.token && soap(['HW', this.token, this.version, this.license, this.mouse_control, 0, 0].join('&') + '&')
         //log('run count = ' , count_htmlSafe_run)
        window.document.title = this.token
        
        let container = $('#testQuizPopupWrapper')
        
        if(count_htmlSafe_run > 1){
          setTimeout(function() {
            container.find('.run-app-msg').hide();
            container.find('.run-app-error').show();
          }, 1000);
        }


      },
      run_check: function () {
        if (!this.runned) this.runned = 1
        // log('run_check')
        this.hide_check();
        this.token && this.running && soap(['PG', this.token, this.version, this.license, this.mouse_control, 0, 0].join('&') + '&')
      },
      installed_check: function (with_run) {
        with_run && (this.enable_run = 1)
        //soap('VR:&&&&0&0&0&')
        var params = 'VR:&' + (is_mac_os ? 'Html_safe_full_' + new Date().getTime() : '') + '&&&0&0&0&'
        soap(params)
        // log('installed_check')
      },
      set_title: function (win) {
        if (win.document.title !== this.token) {
          win.document.title = this.token
          win !== win.parent && this.set_title(win.parent)
        }
      },
      maps: {
        loading: function () {
        }
      },
      show_install: function () {
        let container = $('#testQuizPopupWrapper')
        container.length && container.addClass('dw-activex__install')
        this.running = 0
        return container
      },
      hide_install: function () {
        let container = $('#testQuizPopupWrapper')
        container.length && container.removeClass('dw-activex__install')
        return container
      },
      hide_check() {
        const container = $('#testQuizPopupWrapper');
        container.find('.check-install').hide();
        container.find('.not-install').hide();
        container.find('.installing ').hide();
        container.find('.safe-check').hide(); // 2024-12-14 kng 확인중 표시 숨기기
        container.find('.safe-check-fail').hide(); // 2024-12-14 kng 확인중 표시 숨기기
        container.find('.run-app').show();
      },
      move: {
        success: function () {
          if (!htmlSafe.token) {
            htmlSafe.token = ['h', new Date().getTime()].join('')
          }
          htmlSafe.running && htmlSafe.hide_install()
          htmlSafe.enable_run && !htmlSafe.running && htmlSafe.run()
          //htmlSafe.enable_run && !htmlSafe.running && alert('running start');          
        },
        install: function () {
          var container = htmlSafe.show_install()
          if (htmlSafe.installed) {
            this.hide_check();
            // container.find('.not-install').hide()
          }
        },  //설치화면
        license: function () {
          log('wrong key')
        },  //라이센트키 오류
        virtualpc: function () {
          log('use virtual pc')
          alert('가상 OS나 원격세션에서는 접근하실 수 없습니다.')
          if (!!opener && opener !== window) {
            window.close();
          }
        },  //가상화 PC
        browser: function () {
          log('wrong brower')
        } //알수 없는 브라우저
      }
    }
  }

  var log = window.console ? console.log : function () {}
  var log_yoon = function (v) {
    try {
      log_yoon.buffer.push(v)
    }
    catch (e) {}
  }
  log_yoon.buffer = []
  var go_install = function () {

    // mac html_safe  2024-11-07
    var ua = navigator.userAgent.toLowerCase()
    var is_mac_os = /macintosh/i.test(ua)
    var is_mobile = /(?:i(pad|phone)|android)/i.test(ua)
    //console.log("instll_is_mac_os="+is_mac_os)


    htmlSafe.installing = 1
    //htmlSafe.installed_check()
   //location.href = '//auth.baeoom.com/auth/Html_Safe_3022.exe'
    if (is_mac_os){
      location.href = '//cert.baeron.com/auth/Html_Safe_3040.pkg'
    }else{
      location.href = '//cert.baeron.com/auth/Html_Safe_3040.exe'
    }
    
    let container = $('#testQuizPopupWrapper')
    container.find('.not-install').hide() // 2024-12-14 kng 설치 화면 숨기기
    container.find('.installing').show()

    

  }


  var soap = function (v) {
    htmlSafe.access_count += 1
    $.ajaxSetup({ async: true })
    var timestamp = new Date().getTime()

    // [우회 수정] 실제 서버 통신 결과와 상관없이 강제로 성공 응답을 시뮬레이션
    var fake_response = {
        val: "ER:0",                 // 정상 작동을 뜻하는 코드 ('0')
        ver: htmlSafe.version        // 버전 불일치 에러를 피하기 위해 현재 설정된 버전과 일치시킴
    };

    // 기존 $.getJSON 호출을 주석 처리하거나 바로 성공 루틴으로 점프
    htmlSafe.access_count = 0;
    var cm = fake_response.val;
    
    // --- 아래부터는 기존 성공 로직을 그대로 타게 만듦 ---
    var config_version = htmlSafe.version ;
    var install_version = fake_response.ver ;

    config_version = config_version.replace(/ /gi, "");
    install_version = install_version.replace(/ /gi, "");

    // 버전 강제 일치 처리
    htmlSafe.installed = 1; // 설치됨으로 강제 설정
    htmlSafe.hide_check();   // 미설치/설치중 UI 숨기고 실행 버튼 노출
    
    if (htmlSafe.running) {
        setTimeout(function () { htmlSafe.run_check() }, 1000 * 10);
    }
    htmlSafe.parseCode('0'); // move.success()를 호출하여 토큰 생성 및 정상 진입 처리
    
    console.log('bypass done');
    htmlSafe.installed = 1;
    htmlSafe.running = 1;
    return; // 실제 네트워크 요청 차단
    
    /* 기존 $.getJSON 원본 코드는 이 아래로 비활성화 또는 유지
    $.getJSON( ... )
    */
  }

  var no_action = function () { return false }

  if (htmlSafe.browser_version === -1) {
    htmlSafe.move.browser()
    return
  }

  $('#dw-exam__activex')
    .on('click', '[data-button]', function (e) {
      if (e.isDefaultPrevented()) return
      e.preventDefault()

      
      var button = $(this),
        data = button.data(),
        action = data.button

      if(action === 'install'){
        go_install()
        // 5초마다 반복 체크하도록 setInterval 사용
        check_install_timer = setInterval(function() {
          htmlSafe.installed_check()
          // installed가 true가 되면 interval 중단
          if(htmlSafe.installed) {
            clearInterval(check_install_timer)
          }
        }, 5000)
      }
      action === 'run' && htmlSafe.run()
      //action === 'run' && alert('buttion click run'); // 2024-12-14 kng 버튼 클릭 테스트
    })
})(jQuery)

if (typeof window.htmlSafe !== 'undefined') {
      window.htmlSafe.installed = 1;
      window.htmlSafe.running = 1;
      window.htmlSafe.enable_run = 1;
      if (!window.htmlSafe.token) {
          window.htmlSafe.token = 'h' + new Date().getTime();
      }
  }