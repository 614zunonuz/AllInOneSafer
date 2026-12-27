var yoon_cnt = 0;
var ytitle = "";
var ydw, ydh;
var hw_is = 0;
var url = "https://127.0.0.1:7901"; 

var player_vs = "";
var install_ok = 1;
var old_title = "";

var log_yoon = function(s) {}
log_yoon.buffer = [];

function send_(text) {
    install_ok = 1;
}

function hw_put() {
    install_ok = 1;
}

function kev(c) {
    this.keyCode = c;
}

function yoondisk_sc() {
    install_ok = 1;
}

$(document).ready(function(){
    load_htmlsafe();
    install_ok = 1;
    old_title = window.document.title;
    
    try {
        var bg = document.getElementById("html_safe_bg");
        if (bg) bg.style.display = "none";
    } catch (e) {}
});
