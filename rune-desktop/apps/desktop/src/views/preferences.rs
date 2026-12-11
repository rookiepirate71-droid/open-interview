use super::*;
use crate::account::Profile;
use rune::{TextEdit, text_input};

const TINTS: [(u32, u32); 4] = [
    (0xed5427, 0x962451),
    (0x458b9f, 0x233357),
    (0x798539, 0x1b5345),
    (0x9e65c8, 0x47368c),
];
pub fn initials(profile: &Profile, size: f32) -> El {
    let (a, b) = TINTS[profile.tint];
    let letters = profile
        .name
        .split_whitespace()
        .filter_map(|w| w.chars().next())
        .take(2)
        .collect::<String>()
        .to_uppercase();
    row()
        .size(size, size)
        .center()
        .radius(size / 2.)
        .gradient(srgb(a), srgb(b))
        .child(
            text(letters)
                .font(TextStyle::new(size * 0.37, 720.))
                .color(Color::WHITE),
        )
}

fn field(
    p: OiPalette,
    key: &str,
    label: &str,
    value: &TextEdit,
    edit: fn(&mut AppState) -> &mut TextEdit,
) -> El {
    col()
        .gap(6.)
        .grow(1.)
        .shrink()
        .child(text(label).font(typo::BODY_STRONG).color(p.ink))
        .child(
            text_input(value, typo::BODY)
                .key(key)
                .label(label)
                .single_line()
                .color(p.ink)
                .w_full()
                .h(40.)
                .padding(10.)
                .radius(10.)
                .fill(p.card_alt)
                .border(1., p.rule)
                .on_edit(edit),
        )
}

pub fn view(s: &AppState, p: OiPalette, h: f32) -> El {
    let a = &s.account;
    let body = col().w_full().gap(16.);
    let btn = |id: &str, name: &str, primary: bool, cb: fn(&mut AppState)| {
        action_button(id, name, primary, p, h, cb)
    };
    let copy = |t: &str| note(t, p.ink_muted);
    let setting = |key: &str, title: &str, detail: &str, control: El| {
        panel(
            key,
            title,
            p,
            h,
            col()
                .gap(12.)
                .child(copy(detail))
                .child(row().gap(8.).child(control)),
        )
    };
    match s.screen {
        Screen::Profiles=>{
            let mut cards=col().w_full().gap(10.);
            for (i,profile) in a.saved.profiles.iter().enumerate() {
                let (a1,b)=TINTS[profile.tint];
                let active=i==a.saved.active;
                cards=cards.child(row().key(format!("profile-{i}")).role("button").label(&profile.name)
                    .focusable(true).checked(active).radius(22.).padding(22.).gap(18.).center_y()
                    .linear_gradient(0.38,[(0.,srgb(b)),(1.,srgb(a1))]).hover(Color::WHITE.alpha(0.08))
                    .on_press(move|st:&mut AppState|st.switch_profile(i))
                    .child(initials(profile,60.))
                    .child(col().grow(1.).shrink().gap(4.)
                        .child(text(profile.name.clone()).font(TextStyle::new(23.,710.)).color(Color::WHITE))
                        .child(text(if profile.goal.is_empty(){profile.mode.title().to_string()}else{format!("{}    /    {}",profile.mode.title(),profile.goal)}).font(typo::BODY).color(Color::WHITE).wrap().w_full()))
                    .child(row().radius(16.).fill(Color::BLACK.alpha(0.32)).px(14.).h(32.).center()
                        .child(text(if active {"Active"}else{"Switch"}).font(typo::BODY_STRONG).color(Color::WHITE))));
            }
            let mut actions=row().gap(8.).child(btn("save-profile",if a.creating{"Create profile"}else{"Save changes"},true,AppState::save_profile));
            if !a.creating {
                actions=actions.child(btn("new-profile","New profile",false,|st|{
                    let a=&mut st.account;
                    a.notice.clear(); a.pending_delete=false;a.creating=true;a.name=TextEdit::new("");a.goal=TextEdit::new("");
                })).child(btn("delete-profile",if a.pending_delete {"Confirm removal"}else{"Remove profile"},false,AppState::delete_profile));
            }
            if a.creating || a.pending_delete {actions=actions.child(btn("cancel","Cancel",false,|st|st.account.reset_editor()));}
            let mut editor=col().gap(16.)
                .child(row().gap(14.)
                .child(field(p,"name","Display name",&a.name,|st|&mut st.account.name))
                .child(field(p,"goal","Practice goal (optional)",&a.goal,|st|&mut st.account.goal)));
            if !a.creating {
                let mut colors=row().gap(10.).center_y().child(text("Card color").font(typo::BODY).color(p.ink_muted));
                for (i,(x,y)) in TINTS.into_iter().enumerate(){
                    colors=colors.child(el().key(format!("tint-{i}")).role("button").focusable(true).label(["Coral","Ocean","Forest","Iris"][i]).checked(a.profile().tint==i).size(30.,30.).radius(15.).gradient(srgb(x),srgb(y)).border(2.,if a.profile().tint==i{p.ink}else{p.card_bg}).on_press(move|st:&mut AppState|{st.account.current().tint=i;st.persist()}));
                }
                editor=editor.child(colors);
            }
            body.child(copy("Local accounts share this Windows login. Switching profiles clears the session. Each remembers its practice mode and speaking speed."))
                .child(panel("profile-editor",if a.creating {"New local profile"}else{"Your profile"},p,h,editor.child(actions)))
                .child(cards)
        }
        Screen::Models=>body
            .child(panel("engine","Windows Speech",p,h,col().gap(10.)
                .child(copy("The studio uses the installed English (US) recognizer and Windows voice. Two guided questions and feedback run on your computer."))
                .child(row().child(btn("audio-options","Speaking speed",false,|st|st.navigate(Screen::Settings))))))
            .child(panel("endpoint","Optional coaching with Ollama",p,h,col().gap(14.)
                .child(copy("Use a trusted local service. Saving checks the model list. After practice you can choose to send both answers for a written tip."))
                .child(row().gap(16.)
                    .child(field(p,"port","Port on 127.0.0.1",&a.port,|st|&mut st.account.port))
                    .child(field(p,"model","Model tag",&a.model,|st|&mut st.account.model)))
                .child(copy(&format!("Saved endpoint    http://127.0.0.1:{}    /    {}",a.saved.port,a.saved.model)))
                .child(row().gap(8.).child(btn("test-model","Save and test",true,AppState::save_model))
                    .child(btn("model-keys","Provider keys",false,|st|st.navigate(Screen::Byok))))))
            .child(setting("optional","Optional downloads","Review hardware recommendations and storage before installing additional models. These do not replace Windows Speech.",btn("inspect-hardware","View hardware",false,|st|st.navigate(Screen::Hardware)))),
        Screen::Settings=>{
            let mut speed=row().gap(8.);
            for (rate,label) in [(-2,"Slower"),(0,"Normal"),(2,"Faster")]{
                speed=speed.child(action_button(&format!("speed-{rate}"),label,rate==a.profile().rate,p,h,move|st|{
                    st.account.current().rate=rate;st.persist()
                }));
            }
            body.child(setting("voice","Speaking speed",&format!("Question and feedback speed for {}.",a.profile().name),speed))
                .child(setting("motion","Avatar motion","The orb responds to the speaker and microphone. You can keep the orb still and follow the text prompts.",btn("still",if a.saved.still{"Enable motion"}else{"Reduce motion"},false,|st|{st.account.saved.still=!st.account.saved.still;st.orb.reset();st.persist()})))
                .child(setting("appearance","Appearance","Theme and motion apply to every profile on this device.",btn("appearance-toggle",if p.dark{"Use light theme"}else{"Use dark theme"},false,|st|{st.dark_mode=!st.dark_mode;st.persist()})))
                .child(copy("Shortcuts     Ctrl + 1–4 opens a menu section. Escape stops practice."))
        }
        Screen::Privacy=>body
            .child(setting("data","Microphone and transcript","Windows Speech opens the default microphone for each answer. Stop or press Escape to end practice. The app keeps the transcript in memory until you clear it, switch profiles, start another session or quit.",btn("forget","Clear session now",false,|st|{st.forget();st.account.notice="Session cleared.".into()})))
            .child(setting("accounts","Local account data","Names, goals and preferences are stored in studio.json beside the provider vault. Profiles share device settings and keys. Use separate Windows accounts if you need access controls.",btn("manage","Manage profiles",false,|st|st.navigate(Screen::Profiles))))
            .child(setting("security","Providers and credentials","Optional coaching sends answer text to the configured loopback service when you request it. That service can log or forward data. Downloads and update checks contact external servers. This preview has no Windows Credential Manager integration.",btn("privacy-keys","Review keys and consent",false,|st|st.navigate(Screen::Byok)))),
        Screen::Terms=>body
            .child(panel("practice-terms","Practice use",p,h,copy("This preview is for personal rehearsal. Speech recognition and coaching can be wrong. Check suggestions yourself. No verified grade is produced. Do not use these exercises to make hiring decisions.")))
            .child(panel("permissions","Your content and services",p,h,copy("Use material you have permission to share. Avoid confidential information and get permission before including anyone else’s voice. You control optional model connections. Each service has its own terms and data practices.")))
            .child(panel("license","Software",p,h,copy("The Rune desktop workspace declares the MIT license. The software is provided as is, without warranty. Separate licenses apply to dependencies and downloaded models."))),
        _=>unreachable!(),
    }
}
