// Pedidos · Equipo para Scriptable. Nunca copies una contraseña dentro del código.
const key = "py.nisitec.pedidos.sesion.v1"
const base = "https://www.agenciaviapy.com"
const run = "scriptable:///run?scriptName="+encodeURIComponent(Script.name())
const token=()=>Keychain.contains(key)?Keychain.get(key):""
async function api(action,args={}){
 const req=new Request(base+"/api/equipo")
 req.method="POST"
 req.timeoutInterval=10
 req.headers={"Content-Type":"application/json",...(token()?{"Authorization":"Bearer "+token()}:{})}
 req.body=JSON.stringify({action,...args})
 const data=await req.loadJSON()
 if(req.response.statusCode===401&&Keychain.contains(key))Keychain.remove(key)
 if(data.error)throw Error(data.error)
 return data
}
async function aviso(title,message){
 const a=new Alert()
 a.title=title;a.message=message;a.addAction("Aceptar")
 await a.presentAlert()
}
async function ingresar(){
 const a=new Alert()
 a.title="Pedidos · Equipo"
 a.message="Pegá el enlace recibido del restaurante. Usá tu contraseña de empleado."
 a.addTextField("Enlace de WhatsApp")
 a.addSecureTextField("Contraseña")
 a.addAction("Entrar");a.addCancelAction("Cancelar")
 if(await a.presentAlert()<0)return false
 const res=await api("login",{invite:a.textFieldValue(0).trim().split("#").pop(),password:a.textFieldValue(1),native:true})
 Keychain.set(key,res.token)
 return true
}
async function voz(){
 const text=await Dictation.start("es")
 if(!text)return
 const r=await api("voice",{text})
 await aviso("Pedidos",r.message)
}
async function main(){
 const home=config.runsInWidget
 const w=new ListWidget()
 w.backgroundColor=new Color("#153329")
 w.setPadding(15,16,15,16)
 w.refreshAfterDate=new Date(Date.now()+300000)
 w.url=run
 function label(t,size,color="#ffffff",bold=false){
 const text=w.addText(t);text.font=bold?Font.boldSystemFont(size):Font.systemFont(size);text.textColor=new Color(color);text.minimumScaleFactor=0.75;text.lineLimit=2;return text
 }
 try{
 if(!home&&!token()&&!(await ingresar()))return
 if(!token())throw Error("Abrí el widget para ingresar.")
 if(!home&&args.queryParameters.voz==="1"){await voz();return}
 const data=await api("list")
 const count=s=>data.orders.filter(x=>x.estado===s).length
 const n=count("NUEVO"),p=count("PREPARANDO"),l=count("LISTO")
 const hora=new Date().toTimeString().slice(0,5)
 label("Pedidos  ·  "+hora,16,"#f7d6bc",true)
 w.addSpacer(8)
 label(n+" nuevos  ·  "+p+" en cocina",15)
 label(l+" listos para entregar",15)
 w.addSpacer()
 const mic=label("🎙  Hablar",17,"#ffb886",true)
 mic.url=run+"&voz=1"
 w.refreshAfterDate=new Date(Date.now()+Math.max(1000,Math.min(data.remaining,300000)))
 if(!home){
 const a=new Alert()
 a.title="Pedidos · "+data.shift
 a.message=n+" nuevos · "+p+" en cocina · "+l+" listos"
 a.addAction("Hablar");a.addAction("Ver tablero");a.addAction("Vista del widget");a.addDestructiveAction("Cerrar sesión");a.addCancelAction("Volver")
 const option=await a.presentSheet()
 if(option===0)await voz()
 if(option===1)Safari.open(base+"/equipo")
 if(option===2)await w.presentMedium()
 if(option===3){await api("logout");Keychain.remove(key)}
 }
 }catch(e){
 if(home){label("Pedidos",18,"#f7d6bc",true);w.addSpacer(6);label(token()?"Acceso cerrado o sin conexión":"Tocá para ingresar",14)}
 else await aviso("Pedidos",e.message||"No se pudo conectar")
 }
 if(home)Script.setWidget(w)
}
await main()
Script.complete()
