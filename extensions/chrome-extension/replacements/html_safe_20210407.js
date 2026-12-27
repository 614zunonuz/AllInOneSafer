var safe_flag = 1;
var old_x_title = "";

function errcode(err) {
    safe_flag = 1;
    try {
        var bg = document.getElementById("html_safe_bg");
        if (bg) bg.style.display = "none"; 
    } catch(e) {}
}

function OcxInstallError() {
   alert("설치 오류");
}

function getVersion() {
    return 11;
}

var ver = getVersion();

function load_htmlsafe() {
    try {
        var bg = document.getElementById('html_safe_bg');
        if (bg) bg.style.display = "none";
    } catch(e) {}
}

function unload_htmlsafe() {}
