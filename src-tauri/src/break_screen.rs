use serde::Deserialize;
use std::{sync::{atomic::{AtomicU64, Ordering}, Mutex}, time::{Duration, Instant}};
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

pub const BREAK_WINDOW_PREFIX: &str = "break-overlay-";
pub const BREAK_WINDOW_DENYLIST: [&str; 8] = [
    "break-overlay-0","break-overlay-1","break-overlay-2","break-overlay-3",
    "break-overlay-4","break-overlay-5","break-overlay-6","break-overlay-7",
];
const WATER_WINDOW:&str="desktop-water-burst";
pub const TRANSIENT_WINDOWS:[&str;9]=[BREAK_WINDOW_DENYLIST[0],BREAK_WINDOW_DENYLIST[1],BREAK_WINDOW_DENYLIST[2],BREAK_WINDOW_DENYLIST[3],BREAK_WINDOW_DENYLIST[4],BREAK_WINDOW_DENYLIST[5],BREAK_WINDOW_DENYLIST[6],BREAK_WINDOW_DENYLIST[7],WATER_WINDOW];
static WATER_REPLAY:AtomicU64=AtomicU64::new(0);
static GENERATION: AtomicU64 = AtomicU64::new(0);
static ACTIVE: AtomicU64 = AtomicU64::new(0);
static DESKTOP_WATER: AtomicU64 = AtomicU64::new(0);
static CHANGE: Mutex<()> = Mutex::new(());
static HEARTBEAT: [AtomicU64; 8] = [const { AtomicU64::new(0) }; 8];
fn now_secs() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs() }
#[cfg(windows)]
fn native_escape(window: &tauri::WebviewWindow, id:u64, preview:bool) -> tauri::Result<()> {
    use webview2_com::{AcceleratorKeyPressedEventHandler, Microsoft::Web::WebView2::Win32::COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN};
    let app=window.app_handle().clone();
    window.with_webview(move |web|unsafe {
        let mut token=0;
        // This controller belongs to this window only. No global hotkey or keyboard hook.
        let callback=AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
            if let Some(e)=args {
                let mut key=0; let mut kind=COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN;
                e.VirtualKey(&mut key)?; e.KeyEventKind(&mut kind)?;
                if key==27 && kind==COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN {
                    e.SetHandled(true)?;
                    let owner=app.clone();tauri::async_runtime::spawn_blocking(move || finish(&owner,id,if preview{"close"}else{"skip"}));
                }
            }
            Ok(())
        }));
        let _=web.controller().add_AcceleratorKeyPressed(&callback,&mut token);
    })
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct BreakAppearance { pub theme:String, pub font:String, pub density:String }
#[derive(Debug, Deserialize)]
#[serde(rename_all="camelCase")]
pub struct BreakScreenPayload {
    pub duration_secs:u64, pub phase:String, pub strict:bool, pub drink_water:bool,
    #[serde(default)] pub preview:bool,
    #[serde(default)] pub appearance:BreakAppearance,
}
fn destroy_windows(app:&tauri::AppHandle) {
    for (label,w) in app.webview_windows(){
        if label.starts_with(BREAK_WINDOW_PREFIX)||label==WATER_WINDOW{let _=w.destroy();}
    }
}
pub fn close_all_break_windows(app:&tauri::AppHandle) {
    ACTIVE.store(0,Ordering::SeqCst);
    DESKTOP_WATER.store(0,Ordering::SeqCst);
    destroy_windows(app);
}
fn finish(app:&tauri::AppHandle, id:u64, action:&str){
    let _guard=CHANGE.lock().unwrap_or_else(|x|x.into_inner());
    if id==0 || ACTIVE.compare_exchange(id,0,Ordering::SeqCst,Ordering::SeqCst).is_err(){return;}
    DESKTOP_WATER.store(0,Ordering::SeqCst);
    destroy_windows(app);
    if let Some(main)=app.get_webview_window("main"){let _=main.emit("focus-matrix://break-screen-action",action);}
}

// Ordinary hydration uses only a shallow transparent, non-activating, click-through strip.
#[tauri::command]
pub async fn open_desktop_water(app:tauri::AppHandle,window:tauri::WebviewWindow)->Result<(),String>{
    if window.label()!="main"{return Err("Main window required".into());}
    let _guard=CHANGE.lock().map_err(|_|"Water reminder busy".to_string())?;
    if ACTIVE.load(Ordering::SeqCst)!=0 {
        if DESKTOP_WATER.load(Ordering::SeqCst)!=0 {
            if let Some(w)=app.get_webview_window(WATER_WINDOW){
                WATER_REPLAY.fetch_add(1,Ordering::SeqCst);
                w.eval("window.dispatchEvent(new Event('water-replay'))").map_err(|e|e.to_string())?;
            }
        }
        return Ok(());
    }
    let m=window.current_monitor().ok().flatten().or_else(||app.primary_monitor().ok().flatten()).ok_or("No desktop monitor")?;
    let id=GENERATION.fetch_add(1,Ordering::SeqCst)+1;
    ACTIVE.store(id,Ordering::SeqCst);DESKTOP_WATER.store(id,Ordering::SeqCst);
    let url=format!("water.html?session={id}");
    let result=(||->tauri::Result<()>{
        let w=WebviewWindowBuilder::new(&app,WATER_WINDOW,WebviewUrl::App(url.into()))
           .title("知序 · 喝水提示").visible(false).focused(false).focusable(false).transparent(true)
           .background_color(tauri::window::Color(0,0,0,0)).shadow(false).decorations(false).skip_taskbar(true)
           .resizable(false).always_on_top(true).build()?;
        let h=(m.size().height as f64*0.35).min(335.*m.scale_factor()).round() as u32;
        w.set_size(tauri::PhysicalSize::new(m.size().width,h))?;
        w.set_position(tauri::PhysicalPosition::new(m.position().x,m.position().y+(m.size().height-h) as i32))?;
        w.set_ignore_cursor_events(true)?;
        Ok(())
    })();
    if let Err(e)=result{close_all_break_windows(&app);return Err(e.to_string());}
    let handle=app.clone();
    std::thread::spawn(move||{
        let start=Instant::now();let mut shown=None;let mut revision=WATER_REPLAY.load(Ordering::SeqCst);
        while ACTIVE.load(Ordering::SeqCst)==id{
            std::thread::sleep(Duration::from_millis(250));
            if ACTIVE.load(Ordering::SeqCst)!=id{break;}
            let rev=WATER_REPLAY.load(Ordering::SeqCst);if rev!=revision{revision=rev;if shown.is_some(){shown=Some(Instant::now());}}
            if shown.is_none() && handle.get_webview_window(WATER_WINDOW).and_then(|w|w.is_visible().ok()).unwrap_or(false){shown=Some(Instant::now());}
            if shown.map(|t:Instant|t.elapsed()>=Duration::from_secs(9)).unwrap_or(start.elapsed()>=Duration::from_secs(5)){
                finish(&handle,id,"close");break;
            }
        }
    });
    Ok(())
}

#[tauri::command]
pub async fn desktop_water_ready(window:tauri::WebviewWindow,session:u64)->Result<(),String>{
    let _guard=CHANGE.lock().map_err(|_|"Water reminder busy".to_string())?;
    if window.label()!=WATER_WINDOW || session==0 || DESKTOP_WATER.load(Ordering::SeqCst)!=session{return Ok(());}
    #[cfg(windows)] {
        use windows::Win32::UI::WindowsAndMessaging::{ShowWindow,SW_SHOWNOACTIVATE};
        let hwnd=window.hwnd().map_err(|e|e.to_string())?;
        let _=unsafe {ShowWindow(hwnd,SW_SHOWNOACTIVATE)};
        Ok(())
    }
    #[cfg(not(windows))] {window.show().map_err(|e|e.to_string())}
}

// WebView2 cannot create a secondary webview in a synchronous command on Windows.
#[tauri::command]
pub async fn open_break_screen(app:tauri::AppHandle,payload:BreakScreenPayload)->Result<(),String>{
    let _guard=CHANGE.lock().map_err(|_|"休息窗口不可用".to_string())?;
    close_all_break_windows(&app);
    let id=GENERATION.fetch_add(1,Ordering::SeqCst)+1;
    ACTIVE.store(id,Ordering::SeqCst);
    let duration=payload.duration_secs.clamp(5,7200);
    let phase=if payload.phase=="long-break"{"long-break"}else{"short-break"};
    let preview=payload.preview;
    let theme=match payload.appearance.theme.as_str(){"warm-gray"=>"warm-gray","light"=>"light",_=>"classic"};
    let font=match payload.appearance.font.as_str(){"small"=>"small","large"=>"large",_=>"medium"};
    let density=if payload.appearance.density=="compact"{"compact"}else{"comfortable"};
    let monitors=app.available_monitors().unwrap_or_default();
    let count=monitors.len().clamp(1,BREAK_WINDOW_DENYLIST.len());
    for i in 0..count {
        let url=format!("break.html?duration={duration}&phase={phase}&strict={}&water={}&preview={}&monitor={i}&session={id}&theme={theme}&font={font}&density={density}",payload.strict as u8,payload.drink_water as u8,preview as u8);
        HEARTBEAT[i].store(now_secs(),Ordering::SeqCst);
        let mut b=WebviewWindowBuilder::new(&app,BREAK_WINDOW_DENYLIST[i],WebviewUrl::App(url.into()))
            .title("知序 · 休息时间").visible(false).focused(false).decorations(false)
            .always_on_top(false).skip_taskbar(false).resizable(false);
        if let Some(m)=monitors.get(i){
            let s=m.scale_factor().max(1.);
            b=b.position(m.position().x as f64/s,m.position().y as f64/s)
               .inner_size(m.size().width as f64/s,m.size().height as f64/s);
        }
        match b.build(){
            Ok(w)=>{
                #[cfg(windows)]
                if let Err(e)=native_escape(&w,id,preview){close_all_break_windows(&app);return Err(e.to_string());}
                // Leave Alt+F4 and the taskbar Close action native. Closing any monitor ends the session.
                let a=app.clone();
                w.on_window_event(move |e|if matches!(e,tauri::WindowEvent::CloseRequested{..}){
                    let h=a.clone();tauri::async_runtime::spawn_blocking(move ||finish(&h,id,if preview{"close"}else{"skip"}));
                });
            }
            Err(e)=>{close_all_break_windows(&app);return Err(e.to_string());}
        }
    }
    let handle=app.clone();
    std::thread::spawn(move ||{
        let started=Instant::now();let mut checked=false;
        while ACTIVE.load(Ordering::SeqCst)==id{
            std::thread::sleep(Duration::from_secs(1));
            if ACTIVE.load(Ordering::SeqCst)!=id{break;}
            let elapsed=started.elapsed();
            if !checked && elapsed>=Duration::from_secs(8){
                checked=true;
                let ready=BREAK_WINDOW_DENYLIST[..count].iter().all(|label|handle.get_webview_window(label).and_then(|w|w.is_visible().ok()).unwrap_or(false));
                if !ready{finish(&handle,id,"close");break;}
            }
            if checked && HEARTBEAT[..count].iter().any(|beat|now_secs().saturating_sub(beat.load(Ordering::SeqCst))>9){finish(&handle,id,"close");break;}
            if elapsed>=Duration::from_secs(duration+8){finish(&handle,id,if preview{"close"}else{"done"});break;}
        }
    });
    Ok(())
}

#[tauri::command]
pub fn break_screen_heartbeat(window:tauri::WebviewWindow,session:u64){
    if session!=0 && ACTIVE.load(Ordering::SeqCst)==session { if let Some(i)=BREAK_WINDOW_DENYLIST.iter().position(|x|*x==window.label()){HEARTBEAT[i].store(now_secs(),Ordering::SeqCst);} }
}
#[tauri::command]
pub async fn break_screen_ready(window:tauri::WebviewWindow,session:u64)->Result<(),String>{
    let _guard=CHANGE.lock().map_err(|_|"休息窗口不可用".to_string())?;
    if !window.label().starts_with(BREAK_WINDOW_PREFIX)||session==0||DESKTOP_WATER.load(Ordering::SeqCst)!=0||ACTIVE.load(Ordering::SeqCst)!=session{return Ok(());}
    window.set_fullscreen(true).and_then(|_|window.show()).map_err(|e|e.to_string())?;
    if window.label()==BREAK_WINDOW_DENYLIST[0]{let _=window.set_focus();}
    Ok(())
}
#[tauri::command]
pub async fn close_break_screen(app:tauri::AppHandle,window:tauri::WebviewWindow,session:u64,action:String)->Result<(),String>{
    if window.label().starts_with(BREAK_WINDOW_PREFIX)&&matches!(action.as_str(),"done"|"close"|"skip"|"postpone"){finish(&app,session,&action);}
    Ok(())
}
