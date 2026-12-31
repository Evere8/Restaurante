'use client'
import { ReporteVoz, usePedidoDictado } from '@/components/ConsultaVoz'
import { ConfirmarPedidoVoz } from '@/components/OperacionesVoz'
import { useDesign } from '@/components/DisenoVoz'
import { activePromo } from '@/lib/asistente.mjs'
import { clean, quote, choices, voiceRights, matchName } from '@/lib/accionesVoz.mjs'
import { methods } from '@/lib/salon.mjs'
import {AvisosSalon} from '@/components/AtencionMesa'

import { useEffect, useState, useRef } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { useCurrency } from '@/contexts/CurrencyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { paidOrderLabel, paymentMethodLabel, quickPaymentMethods } from '@/lib/orderPaymentMethods'
import Sidebar from '@/components/Sidebar'
import CustomerSearchInput from '@/components/CustomerSearchInput'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Plus, Minus, ShoppingCart, Search, Trash2, Edit, Play, CheckCircle, Volume2, VolumeX, Users, UserPlus, X, CreditCard } from 'lucide-react'
import OrderTimer from '@/components/OrderTimer'
import { toast } from 'sonner'

const TAKEAWAY_PREFIX = '🥡 PARA LLEVAR - '

const stripNewItemPrefix = (name = '') => name.replace(/^🆕\s*/, '')
const stripTakeawayPrefix = (name = '') => stripNewItemPrefix(name).replace(/^🥡\s*PARA LLEVAR\s*-\s*/i, '')
const isTakeawaySnapshot = (name = '') => /^🆕\s*🥡\s*PARA LLEVAR\s*-/i.test(name) || /^🥡\s*PARA LLEVAR\s*-/i.test(name)
const isTakeawayItem = (item) => Boolean(item?.para_llevar || isTakeawaySnapshot(item?.nombre_item_snapshot || item?.nombre || ''))
const getDisplayItemName = (name = '') => stripTakeawayPrefix(name)
const formatOrderItemSnapshot = (item, { nuevo = false } = {}) => {
  const promoName = item.tiene_promo
    ? `${stripTakeawayPrefix(item.nombre)} (${item.promo_descuento}% OFF)`
    : stripTakeawayPrefix(item.nombre)
  return `${nuevo ? '🆕 ' : ''}${isTakeawayItem(item) ? TAKEAWAY_PREFIX : ''}${promoName}`
}

export default function PedidosPage() {
  const { user, restaurant, loading: authLoading } = useAuth()
  const { formatCurrency } = useCurrency()
  const { layout } = useDesign(restaurant?.id,user,true)
  const orderGrid=layout==='wide'?'grid grid-cols-1 gap-4':layout==='compact'?'grid grid-cols-1 gap-1 md:grid-cols-2 [&>div>div]:p-2 [&_button]:text-xs':'grid grid-cols-1 gap-2 md:grid-cols-2'
  const { colors: themeColors } = useTheme()
  const router = useRouter()
  const [categories, setCategories] = useState([])
  const [products, setProducts] = useState([])
  const [selectedCategory, setSelectedCategory] = useState(null)
  const [cart, setCart] = useState([])
  const { pending, setPending } = usePedidoDictado()
  const [voice, setVoice] = useState(null)
  const [review, setReview] = useState(null)
  const [showCart, setShowCart] = useState(false)
  const [unresolved, setUnresolved] = useState([])
  const consumed = useRef(null)
  const [searchTerm, setSearchTerm] = useState('')
  const [searchEnProceso, setSearchEnProceso] = useState('')
  const [searchEntregados, setSearchEntregados] = useState('')
  const [customers, setCustomers] = useState([])
  const [promotions, setPromotions] = useState([]) // Estado para promociones
  const [orders, setOrders] = useState({
    enProceso: [],     // Pedidos nuevos y en preparación
    entregados: []
  })
  const [editingOrder, setEditingOrder] = useState(null)
  const previousOrders = useRef(null)
  const orderVersion = useRef(0)
  const soundRef = useRef(true)
  const [soundEnabled, setSoundEnabled] = useState(true)
  soundRef.current = soundEnabled

  // Estados para Cuentas Separadas
  const [cuentasSeparadas, setCuentasSeparadas] = useState(false)
  const [cuentas, setCuentas] = useState([]) // Array de {nombre: string, productos: array}
  const [cuentaActiva, setCuentaActiva] = useState(0) // Índice de la cuenta activa
  const [nombreCuentaDialog, setNombreCuentaDialog] = useState(false)
  const [nuevoNombreCuenta, setNuevoNombreCuenta] = useState('')
  const [grupoMesaId, setGrupoMesaId] = useState(null)

  const [orderForm, setOrderForm] = useState({
    tipo: 'SALA',
    mesa: '',
    customer_id: '',
    customer_nombre: '',
    customer_telefono: '',
    nota_cliente: '',
    nota_cocina: ''
  })

  const [createDialogOpen, setCreateDialogOpen] = useState(false)
  const [editDialogOpen, setEditDialogOpen] = useState(false)
  const [addItemsDialogOpen, setAddItemsDialogOpen] = useState(false)
  const [addingToOrder, setAddingToOrder] = useState(null) // Pedido al que se agregará más productos
  const [paymentOrderId, setPaymentOrderId] = useState(null)
  const [savingPaymentOrderId, setSavingPaymentOrderId] = useState(null)

  useEffect(() => {
    if (!authLoading && !user) {
      router.push('/login')
    }
  }, [user, authLoading, router])

  useEffect(() => {
    // Cargar preferencia de sonido
    const saved = localStorage.getItem('pedidosSoundEnabled')
    if (saved !== null) {
      setSoundEnabled(saved === 'true')
    }
  }, [])

  useEffect(() => {
    if (user && restaurant) {
      loadCategories()
      loadProducts()
      loadCustomers()
      loadOrders()
      loadPromotions() // Cargar promociones

      // Auto-refresh cada 15 segundos para detectar nuevos pedidos
      const interval = setInterval(() => { if (!document.hidden) loadOrders() }, 5000)
      return () => clearInterval(interval)
    }
  }, [user, restaurant])

  // Reproducir sonido cuando hay nuevo pedido - SONIDO MÁS LARGO
  const playNotificationSound = () => {
    if (!soundRef.current) return

    try {
      // Crear un sonido más largo de notificación usando Web Audio API
      const audioContext = new (window.AudioContext || window.webkitAudioContext)()

      // Secuencia de tonos para sonido más largo y notorio
      const playTone = (frequency, startTime, duration) => {
        const oscillator = audioContext.createOscillator()
        const gainNode = audioContext.createGain()

        oscillator.connect(gainNode)
        gainNode.connect(audioContext.destination)

        oscillator.frequency.value = frequency
        oscillator.type = 'sine'

        gainNode.gain.setValueAtTime(0.4, audioContext.currentTime + startTime)
        gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + startTime + duration)

        oscillator.start(audioContext.currentTime + startTime)
        oscillator.stop(audioContext.currentTime + startTime + duration)
      }

      // Secuencia de 6 tonos para hacer el sonido más largo (~3 segundos)
      playTone(800, 0, 0.3)
      playTone(1000, 0.35, 0.3)
      playTone(1200, 0.7, 0.3)
      playTone(800, 1.05, 0.3)
      playTone(1000, 1.4, 0.3)
      playTone(1200, 1.75, 0.5)
      setTimeout(()=>audioContext.close().catch(()=>{}),2600)

    } catch (error) {
      console.log('Audio not supported:', error)
    }
  }

  const toggleSound = () => {
    const newValue = !soundEnabled
    setSoundEnabled(newValue)
    localStorage.setItem('pedidosSoundEnabled', String(newValue))
    toast.success(newValue ? 'Sonido activado' : 'Sonido desactivado')
  }

  const loadCategories = async () => {
    const { data } = await supabase
      .from('menu_categories')
      .select('*')
      .eq('restaurant_id', restaurant.id)
      .eq('activo', true)
      .order('orden', { ascending: true })
    setCategories(data || [])
  }

  const loadProducts = async () => {
    const { data } = await supabase
      .from('menu_items')
      .select('*')
      .eq('restaurant_id', restaurant.id)
      .eq('disponible', true)
    setProducts(data || [])
  }

  // Cargar promociones activas
  const loadPromotions = async () => {
    const { data, error } = await supabase
      .from('promociones')
      .select('*, promocion_items(*, menu_items(id, nombre, precio_base))')
      .eq('restaurant_id', restaurant.id)
      .eq('activa', true)

    if (error) {
      console.error('Error cargando promociones:', error)
    }
    setPromotions(data || [])
  }

  // Obtener promoción activa para un producto
  useEffect(()=>{
    if(!restaurant?.id)return
    const reload=()=>loadPromotions()
    window.addEventListener('crm:promos',reload)
    return ()=>window.removeEventListener('crm:promos',reload)
  },[restaurant?.id])

  const getProductPromotion = (productId, source = voice?.promos) => {
    for (const promo of source || promotions) {
      const hasProduct = promo.promocion_items?.some(pi => pi.menu_item_id === productId)
      if (hasProduct && activePromo(promo) && (source || promo.activa)) {
        return promo
      }
    }
    return null
  }

  // Calcular precio con descuento
  const getDiscountedPrice = (product, source) => {
    const promo = getProductPromotion(product.id, source)
    if (!promo) return null

    if (promo.tipo_descuento === 'porcentaje') {
      return {
        precioOriginal: parseFloat(product.precio_base),
        precioFinal: Math.round(parseFloat(product.precio_base) * (1 - promo.porcentaje_descuento / 100)),
        tipo: 'porcentaje',
        descuento: promo.porcentaje_descuento,
        nombrePromo: promo.nombre
      }
    } else if (promo.tipo_descuento === '2x1') {
      return {
        precioOriginal: parseFloat(product.precio_base),
        precioFinal: parseFloat(product.precio_base), // Precio unitario igual, pero llevas 2
        tipo: '2x1',
        descuento: 50,
        nombrePromo: promo.nombre
      }
    }
    return null
  }

  const loadCustomers = async () => {
    const { data } = await supabase
      .from('customers')
      .select('*')
      .eq('restaurant_id', restaurant.id)
      .order('nombre', { ascending: true })
    setCustomers(data || [])
  }

  const loadOrders = async () => {
    const rev=++orderVersion.current
    const twoDaysAgo = new Date()
    twoDaysAgo.setDate(twoDaysAgo.getDate() - 2)

    const { data, error } = await supabase
      .from('orders')
      .select('*, order_items(*), customers(nombre, ruc, telefono)')
      .eq('restaurant_id', restaurant.id)
      .gte('created_at', twoDaysAgo.toISOString())
      .order('created_at', { ascending: false })

    if (error || orderVersion.current!==rev) return
    // Los pedidos PENDIENTE son exclusivamente para Cobros → Pendientes.
    // En Pedidos solo se muestran los que aún se preparan y los entregados.
    const categorized = {
      enProceso: [],
      entregados: []
    }

    if (data) {
      data.forEach(order => {
        if (order.estado === 'NUEVO' || order.estado === 'PREPARANDO' || order.estado === 'LISTO') {
          categorized.enProceso.push(order)
        } else if (order.estado === 'ENTREGADO') {
          categorized.entregados.push(order)
        }
      })
    }

    // Detectar si hay nuevos pedidos
    if(previousOrders.current && categorized.enProceso.some(order => !previousOrders.current.has(order.id))) {
      playNotificationSound()
      toast.info('🔔 ¡Nuevo pedido recibido!')
    }
    previousOrders.current = new Set(categorized.enProceso.map(o=>o.id))

    setOrders(categorized)
  }

  useEffect(() => {
    const handlePaymentComplete = (event) => {
      if (event.origin !== window.location.origin || event.data?.type !== 'crm-restaurante:payment-complete') return
      setPaymentOrderId(null)
      loadOrders()
    }

    window.addEventListener('message', handlePaymentComplete)
    return () => window.removeEventListener('message', handlePaymentComplete)
  }, [])

  // Funciones para cambiar estado del pedido
  const handleIniciarPreparacion = async (orderId) => {
    try {
      const { error } = await supabase
        .from('orders')
        .update({
          estado: 'PREPARANDO',
          tiempo_inicio_preparacion: new Date().toISOString(),
          tiempo_listo: null
        })
        .eq('id', orderId)

      if (error) throw error
      toast.success('Pedido en preparación')
      loadOrders()
    } catch (error) {
      console.error('Error:', error)
      toast.error('Error al actualizar pedido')
    }
  }

  const handleMarcarListo = async (orderId) => {
    try {
      // Marcar como ENTREGADO directamente (salta LISTO)
      const { error } = await supabase
        .from('orders')
        .update({
          estado: 'ENTREGADO',
          tiempo_listo: new Date().toISOString()
        })
        .eq('id', orderId)

      if (error) throw error
      toast.success('Pedido marcado como entregado')
      loadOrders()
    } catch (error) {
      console.error('Error:', error)
      toast.error('Error al actualizar pedido')
    }
  }

  // Funciones para Cuentas Separadas
  const iniciarCuentasSeparadas = () => {
    if (voice && (unresolved.length || voice.draft.method || voice.draft.estado !== 'NUEVO')) {
      toast.info('Para separar cuentas, revisá los productos y elegí Nuevo y Pendiente de cobro.')
      return
    }
    setNuevoNombreCuenta(orderForm.customer_nombre)
    setNombreCuentaDialog(true)
  }

  const agregarNuevaCuenta = () => {
    setNuevoNombreCuenta('')
    setNombreCuentaDialog(true)
  }

  const confirmarNuevaCuenta = () => {
    if (!nuevoNombreCuenta.trim()) {
      toast.error('Ingresa un nombre para la cuenta')
      return
    }

    const nuevaCuenta = {
      nombre: nuevoNombreCuenta.trim(),
      productos: cuentas.length ? [] : [...cart]
    }

    if (!cuentas.length) {
      setCuentasSeparadas(true)
      setGrupoMesaId(crypto.randomUUID())
      setCart([])
    }
    setCuentas([...cuentas, nuevaCuenta])
    setCuentaActiva(cuentas.length) // Activar la nueva cuenta
    setNombreCuentaDialog(false)
    setNuevoNombreCuenta('')
    toast.success(`Cuenta "${nuevaCuenta.nombre}" creada`)
  }

  const eliminarCuenta = (index) => {
    if (cuentas.length <= 1) {
      toast.error('Debe haber al menos una cuenta')
      return
    }

    const nuevasCuentas = cuentas.filter((_, i) => i !== index)
    setCuentas(nuevasCuentas)

    if (cuentaActiva >= nuevasCuentas.length) {
      setCuentaActiva(nuevasCuentas.length - 1)
    }
  }

  const cancelarCuentasSeparadas = () => {
    setCuentasSeparadas(false)
    setCuentas([])
    setCuentaActiva(0)
    setGrupoMesaId(null)
    const combined = new Map()
    for (const item of cuentas.flatMap(c => c.productos)) {
      const prev = combined.get(item.id)
      combined.set(item.id, { ...item, cantidad: item.cantidad + (prev?.cantidad || 0),
        para_llevar: item.para_llevar || !!prev?.para_llevar })
    }
    setCart([...combined.values()])
  }

  const cartProduct = (product, promoInfo) => {
    return {
      ...product,
      precio_original: parseFloat(product.precio_base),
      precio_base: promoInfo ? promoInfo.precioFinal : parseFloat(product.precio_base),
      tiene_promo: !!promoInfo,
      promo_tipo: promoInfo?.tipo || null,
      promo_descuento: promoInfo?.descuento || 0,
      promo_nombre: promoInfo?.nombrePromo || null,
      para_llevar: false
    }
  }

  const addToCart = (product, quantity = 1) => {
    const promoInfo = getDiscountedPrice(product)
    const productToAdd = cartProduct(product, promoInfo)
    if (cuentasSeparadas && cuentas.length > 0) {
      // Modo cuentas separadas: agregar a la cuenta activa
      const nuevasCuentas = [...cuentas]
      const cuentaActual = nuevasCuentas[cuentaActiva]
      const existingItem = cuentaActual.productos.find(item => item.id === product.id)

      if (existingItem) {
        cuentaActual.productos = cuentaActual.productos.map(item =>
          item.id === product.id
            ? { ...item, cantidad: item.cantidad + quantity }
            : item
        )
      } else {
        cuentaActual.productos.push({ ...productToAdd, cantidad: quantity })
      }

      setCuentas(nuevasCuentas)
      const promoMsg = promoInfo ? ` (${promoInfo.descuento}% OFF)` : ''
      toast.success(`${product.nombre}${promoMsg} agregado a cuenta de ${cuentaActual.nombre}`)
    } else {
      // Modo normal
      const existingItem = cart.find(item => item.id === product.id)
      if (existingItem) {
        setCart(cart.map(item =>
          item.id === product.id
            ? { ...item, cantidad: item.cantidad + quantity }
            : item
        ))
      } else {
        setCart([...cart, { ...productToAdd, cantidad: quantity }])
      }
      const promoMsg = promoInfo ? ` (${promoInfo.descuento}% OFF)` : ''
      toast.success(`${product.nombre}${promoMsg} agregado al carrito`)
    }
  }

  const updateCartQuantity = (productId, delta) => {
    if (cuentasSeparadas && cuentas.length > 0) {
      const nuevasCuentas = [...cuentas]
      nuevasCuentas[cuentaActiva].productos = nuevasCuentas[cuentaActiva].productos
        .map(item => {
          if (item.id === productId) {
            const newQuantity = item.cantidad + delta
            return newQuantity > 0 ? { ...item, cantidad: newQuantity } : null
          }
          return item
        })
        .filter(Boolean)
      setCuentas(nuevasCuentas)
    } else {
      setCart(cart.map(item => {
        if (item.id === productId) {
          const newQuantity = item.cantidad + delta
          return newQuantity > 0 ? { ...item, cantidad: newQuantity } : null
        }
        return item
      }).filter(Boolean))
    }
  }

  const removeFromCart = (productId) => {
    if (cuentasSeparadas && cuentas.length > 0) {
      const nuevasCuentas = [...cuentas]
      nuevasCuentas[cuentaActiva].productos = nuevasCuentas[cuentaActiva].productos
        .filter(item => item.id !== productId)
      setCuentas(nuevasCuentas)
    } else {
      setCart(cart.filter(item => item.id !== productId))
    }
  }

  const toggleCartItemTakeaway = (productId) => {
    if (cuentasSeparadas && cuentas.length > 0) {
      const nuevasCuentas = [...cuentas]
      nuevasCuentas[cuentaActiva].productos = nuevasCuentas[cuentaActiva].productos.map(item =>
        item.id === productId ? { ...item, para_llevar: !isTakeawayItem(item) } : item
      )
      setCuentas(nuevasCuentas)
      return
    }

    setCart(cart.map(item =>
      item.id === productId ? { ...item, para_llevar: !isTakeawayItem(item) } : item
    ))
  }

  const calculateTotal = () => {
    if (cuentasSeparadas && cuentas.length > 0) {
      return cuentas[cuentaActiva]?.productos?.reduce((sum, item) =>
        sum + (parseFloat(item.precio_base) * item.cantidad), 0) || 0
    }
    return cart.reduce((sum, item) => sum + (parseFloat(item.precio_base) * item.cantidad), 0)
  }

  const calculateTotalCuenta = (cuenta) => {
    return cuenta.productos.reduce((sum, item) =>
      sum + (parseFloat(item.precio_base) * item.cantidad), 0)
  }

  const calculateTotalGeneral = () => {
    if (cuentasSeparadas && cuentas.length > 0) {
      return cuentas.reduce((total, cuenta) =>
        total + calculateTotalCuenta(cuenta), 0)
    }
    return calculateTotal()
  }

  const getCurrentCartItems = () => {
    if (cuentasSeparadas && cuentas.length > 0) {
      return cuentas[cuentaActiva]?.productos || []
    }
    return cart
  }

  const handleMarcarEntregado = async (orderId) => {
    try {
      const { error } = await supabase
        .from('orders')
        .update({
          estado: 'ENTREGADO',
          tiempo_listo: new Date().toISOString()
        })
        .eq('id', orderId)

      if (error) throw error
      toast.success('Pedido marcado como entregado')
      loadOrders()
    } catch (error) {
      console.error('Error:', error)
      toast.error('Error al actualizar pedido')
    }
  }

  const isOrderMarkedPaid = (order) => Boolean(order?.metodo_pago && order?.fecha_pago)

  const handleSetYaPagado = async (order, method) => {
    if (savingPaymentOrderId) return
    setSavingPaymentOrderId(order.id)
    try {
      const { data, error } = await supabase
        .from('orders')
        .update({
          metodo_pago: method,
          fecha_pago: method ? (order.fecha_pago || new Date().toISOString()) : null
        })
        .eq('id', order.id)
        .eq('restaurant_id', restaurant.id)
        .neq('estado', 'PAGADO')
        .select('id')
        .maybeSingle()

      if (error) throw error
      if (!data) throw new Error('El pedido ya fue cobrado o no está disponible')
      toast.success(method ? `Pago registrado: ${paymentMethodLabel(method)}` : 'Marca de pago quitada')
      await loadOrders()
    } catch (error) {
      console.error('Error marcando pago:', error)
      toast.error('Error al actualizar el pago')
    } finally {
      setSavingPaymentOrderId(null)
    }
  }

  const paidMethodSelector = (order) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="sm"
          variant={isOrderMarkedPaid(order) ? 'default' : 'outline'}
          className={isOrderMarkedPaid(order) ? 'bg-green-600 hover:bg-green-700 text-white' : 'border-green-300 text-green-700 hover:bg-green-50'}
          disabled={Boolean(savingPaymentOrderId)}
          title={isOrderMarkedPaid(order) ? `${paidOrderLabel(order.metodo_pago)}. Cambiar método` : 'Marcar como ya pagado'}
          aria-label={isOrderMarkedPaid(order) ? `${paidOrderLabel(order.metodo_pago)}. Cambiar método` : 'Marcar como ya pagado'}
        >
          <CheckCircle className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup value={order.metodo_pago || ''} onValueChange={(method) => handleSetYaPagado(order, method)}>
          {quickPaymentMethods.map((method) => (
            <DropdownMenuRadioItem key={method} value={method}>
              {paymentMethodLabel(method)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {isOrderMarkedPaid(order) && (
          <DropdownMenuItem onSelect={() => handleSetYaPagado(order, null)} className="text-red-600">Quitar marca de pagado</DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )

  const handleOrderCustomerChange = (name) => {
    setOrderForm((current) => ({
      ...current,
      customer_nombre: name,
      customer_id: '',
      customer_telefono: ''
    }))
  }

  const handleOrderCustomerSelect = (customer) => {
    setOrderForm((current) => ({
      ...current,
      customer_id: customer?.id || '',
      customer_nombre: customer?.nombre || current.customer_nombre,
      customer_telefono: customer?.telefono || ''
    }))
  }

  const resolveOrderCustomer = () => {
    if (orderForm.customer_id) {
      const selected = customers.find((customer) => customer.id === orderForm.customer_id)
      return {
        customer_id: orderForm.customer_id,
        customer_nombre: selected?.nombre || orderForm.customer_nombre || null,
        customer_telefono: selected?.telefono || orderForm.customer_telefono || ''
      }
    }

    const typedName = (orderForm.customer_nombre || '').trim()
    if (!typedName) {
      return { customer_id: null, customer_nombre: null, customer_telefono: '' }
    }

    const normalizedName = typedName.toLocaleLowerCase()
    const matched = customers.find(
      (customer) => (customer.nombre || '').trim().toLocaleLowerCase() === normalizedName
    )

    return {
      customer_id: matched?.id || null,
      customer_nombre: matched?.nombre || typedName,
      customer_telefono: matched?.telefono || orderForm.customer_telefono || ''
    }
  }

  const handleEliminarPedido = async (orderId) => {
    if (!confirm('¿Estás seguro de eliminar este pedido? Esta acción no se puede deshacer.')) {
      return
    }

    try {
      // Primero eliminar items del pedido
      await supabase
        .from('order_items')
        .delete()
        .eq('order_id', orderId)

      // Luego eliminar el pedido
      const { error } = await supabase
        .from('orders')
        .delete()
        .eq('id', orderId)

      if (error) throw error
      toast.success('Pedido eliminado correctamente')
      loadOrders()
    } catch (error) {
      console.error('Error:', error)
      toast.error('Error al eliminar pedido')
    }
  }

  const openEditOrder = (order) => {
    setEditingOrder(order)
    // Generar IDs únicos temporales para items sin menu_item_id válido
    // Usar el ID del order_item para generar un ID estable
    const cartItems = order.order_items.map((item, index) => ({
      id: item.menu_item_id || `temp_item_${item.id || index}`,
      originalMenuItemId: item.menu_item_id,
      orderItemId: item.id, // Guardar el ID del order_item original
      nombre: getDisplayItemName(item.nombre_item_snapshot),
      precio_base: item.precio_unitario,
      cantidad: item.cantidad,
      para_llevar: isTakeawayItem(item)
    }))
    setCart(cartItems)
    setOrderForm({
      tipo: order.tipo,
      mesa: order.mesa || '',
      customer_id: order.customer_id || '',
      customer_nombre: order.customers?.nombre || order.customer_nombre || '',
      customer_telefono: order.customers?.telefono || order.customer_telefono || '',
      nota_cliente: order.nota_cliente || '',
      nota_cocina: order.nota_cocina || ''
    })
    setEditDialogOpen(true)
  }

  const handleUpdateOrder = async () => {
    if (cart.length === 0) {
      toast.error('El carrito está vacío')
      return
    }

    try {
      const subtotal = calculateTotal()
      const total = subtotal
      const resolvedCustomer = resolveOrderCustomer()

      // Actualizar orden - también cambiar estado a NUEVO si viene de ENTREGADO
      const updateData = {
        tipo: orderForm.tipo,
        mesa: orderForm.mesa,
        customer_id: resolvedCustomer.customer_id,
        customer_nombre: resolvedCustomer.customer_nombre,
        nota_cliente: orderForm.nota_cliente,
        nota_cocina: orderForm.nota_cocina,
        total: total
      }

      // Si el pedido estaba entregado, volver a NUEVO
      if (editingOrder.estado === 'ENTREGADO') {
        updateData.estado = 'NUEVO'
      }

      const { error: orderError } = await supabase
        .from('orders')
        .update(updateData)
        .eq('id', editingOrder.id)

      if (orderError) {
        console.error('Error actualizando orden:', orderError)
        throw orderError
      }

      // Eliminar items viejos
      const { error: deleteError } = await supabase
        .from('order_items')
        .delete()
        .eq('order_id', editingOrder.id)

      if (deleteError) {
        console.error('Error eliminando items viejos:', deleteError)
        throw deleteError
      }

      // Insertar items nuevos
      const orderItems = cart.map(item => {
        let menuItemId = null

        // Si tiene originalMenuItemId guardado, usarlo
        if (item.originalMenuItemId) {
          menuItemId = item.originalMenuItemId
        }
        // Si el id no es temporal y parece un UUID válido
        else if (item.id && typeof item.id === 'string' && !item.id.startsWith('temp_') && item.id.length >= 32) {
          menuItemId = item.id
        }

        return {
          order_id: editingOrder.id,
          menu_item_id: menuItemId,
          cantidad: item.cantidad,
          precio_unitario: parseFloat(item.precio_base),
          nombre_item_snapshot: formatOrderItemSnapshot(item)
        }
      })

      const { error: itemsError } = await supabase
        .from('order_items')
        .insert(orderItems)

      if (itemsError) {
        console.error('Error insertando items:', itemsError)
        throw itemsError
      }

      toast.success('Pedido actualizado exitosamente')
      setEditDialogOpen(false)
      setEditingOrder(null)
      setCart([])
      setOrderForm({
        tipo: 'SALA',
        mesa: '',
        customer_id: '',
        nota_cliente: '',
        nota_cocina: ''
      })
      loadOrders()
    } catch (error) {
      console.error('Error actualizando pedido:', error)
      toast.error('Error al actualizar pedido: ' + (error.message || 'Error desconocido'))
    }
  }

  const handleCreateOrder = async () => {
    // Validaciones
    if (cuentasSeparadas) {
      const tieneCuentasConProductos = cuentas.some(c => c.productos.length > 0)
      if (!tieneCuentasConProductos) {
        toast.error('Todas las cuentas están vacías')
        return
      }
    } else if (cart.length === 0) {
      toast.error('El carrito está vacío')
      return
    }

    if (orderForm.tipo === 'SALA' && !orderForm.mesa) {
      toast.error('Debes especificar el número de mesa')
      return
    }

    try {
      if (cuentasSeparadas && cuentas.length > 0) {
        // MODO CUENTAS SEPARADAS: Crear un pedido por cada cuenta
        const pedidosCreados = []

        for (const cuenta of cuentas) {
          if (cuenta.productos.length === 0) continue

          const subtotal = calculateTotalCuenta(cuenta)
          const total = subtotal
          const resolvedCustomer = resolveOrderCustomer()

          // Crear pedido con nombre_cuenta y grupo_mesa_id
          const { data: newOrder, error: orderError } = await supabase
            .from('orders')
            .insert([{
              restaurant_id: restaurant.id,
              customer_id: resolvedCustomer.customer_id,
              customer_nombre: resolvedCustomer.customer_nombre,
              tipo: orderForm.tipo,
              mesa: orderForm.mesa,
              subtotal,
              total,
              estado: 'NUEVO',
              nota_cliente: orderForm.nota_cliente,
              nota_cocina: `Cuenta de: ${cuenta.nombre}${orderForm.nota_cocina ? '\n' + orderForm.nota_cocina : ''}`,
              nombre_cuenta: cuenta.nombre,
              grupo_mesa_id: grupoMesaId
            }])
            .select()
            .single()

          if (orderError) throw orderError

          // Crear items del pedido
          const orderItems = cuenta.productos.map(item => ({
            order_id: newOrder.id,
            menu_item_id: item.id,
            nombre_item_snapshot: formatOrderItemSnapshot(item),
            precio_unitario: parseFloat(item.precio_base),
            cantidad: item.cantidad,
            total_item: parseFloat(item.precio_base) * item.cantidad
          }))

          const { error: itemsError } = await supabase
            .from('order_items')
            .insert(orderItems)

          if (itemsError) throw itemsError

          pedidosCreados.push({ nombre: cuenta.nombre, total })
        }

        // Mostrar resumen de pedidos creados
        const resumen = pedidosCreados.map(p => `${p.nombre}: ${formatCurrency(p.total)}`).join(', ')
        toast.success(`Creados ${pedidosCreados.length} pedidos separados: ${resumen}`)

      } else {
        // MODO NORMAL: Un solo pedido
        const subtotal = calculateTotal()
        const total = subtotal
        const resolvedCustomer = resolveOrderCustomer()

        // Crear pedido
        const { data: newOrder, error: orderError } = await supabase
          .from('orders')
          .insert([{
            restaurant_id: restaurant.id,
            customer_id: resolvedCustomer.customer_id,
            customer_nombre: resolvedCustomer.customer_nombre,
            tipo: orderForm.tipo,
            mesa: orderForm.mesa,
            subtotal,
            total,
            estado: 'NUEVO',
            nota_cliente: orderForm.nota_cliente,
            nota_cocina: orderForm.nota_cocina
          }])
          .select()
          .single()

        if (orderError) throw orderError

        // Crear items del pedido
        const orderItems = cart.map(item => ({
          order_id: newOrder.id,
          menu_item_id: item.id,
          nombre_item_snapshot: formatOrderItemSnapshot(item),
          precio_unitario: parseFloat(item.precio_base),
          cantidad: item.cantidad,
          total_item: parseFloat(item.precio_base) * item.cantidad
        }))

        const { error: itemsError } = await supabase
          .from('order_items')
          .insert(orderItems)

        if (itemsError) throw itemsError

        toast.success('Pedido creado exitosamente')
      }

      setCreateDialogOpen(false)
      resetForm()
      loadOrders()
    } catch (error) {
      console.error('Error creando pedido:', error)
      toast.error('Error al crear pedido')
    }
  }

  const resetForm = () => {
    setVoice(null)
    setReview(null)
    setUnresolved([])
    setSearchTerm('')
    setSelectedCategory(null)
    setShowCart(false)
    setCart([])
    setCuentasSeparadas(false)
    setCuentas([])
    setCuentaActiva(0)
    setGrupoMesaId(null)
    setOrderForm({
      tipo: 'SALA',
      mesa: '',
      customer_id: '',
      customer_nombre: '',
      customer_telefono: '',
      nota_cliente: '',
      nota_cocina: ''
    })
    setEditingOrder(null)
  }

  const openCreateDialog = (dictation = null) => {
    resetForm()
    if (dictation) {
      const { draft, menu, promos } = dictation
      const items = new Map()
      const missing = []
      for (const line of draft.lines) {
        const product = menu.find(p => p.id === line.id)
        if (!product) {
          missing.push(line)
          continue
        }
        items.set(product.id, {
          ...cartProduct(product, getDiscountedPrice(product, promos)),
          cantidad: (items.get(product.id)?.cantidad || 0) + line.cantidad
        })
      }
      setCart([...items.values()])
      setUnresolved(missing)
      setVoice(dictation)
      setShowCart(!!draft.lines.length)
      setOrderForm(form => ({
        ...form, tipo: draft.tipo || 'SALA', mesa: draft.mesa, customer_nombre: draft.name
      }))
    }
    setCreateDialogOpen(true)
  }

  useEffect(() => {
    if (authLoading || !pending || !restaurant || !user) return
    setPending(null)
    if (pending.key === consumed.current || pending.userId !== user.id ||
        pending.local !== restaurant.id || !voiceRights(user).order) return
    consumed.current = pending.key
    openCreateDialog(pending)
  }, [pending, authLoading, restaurant?.id, user?.id, setPending])

  useEffect(() => {
    if (voice && (user?.id !== voice.userId || restaurant?.id !== voice.local || !voiceRights(user).order)) {
      setCreateDialogOpen(false)
      resetForm()
    }
  }, [voice, user, restaurant?.id])

  const changeVoice = patch => setVoice(v => ({ ...v, draft: { ...v.draft, ...patch } }))
  const resolveLine = (i, product) => {
    if (product) addToCart(product, unresolved[i].cantidad)
    setUnresolved(unresolved.filter((_, j) => i !== j))
  }
  const reviewOrder = () => {
    if (voiceWarning) return toast.error(voiceWarning)
    if (orderForm.customer_nombre.trim().length > 80) return toast.error('El nombre admite hasta 80 caracteres.')
    if (orderForm.tipo === 'SALA' && !orderForm.mesa.trim()) return toast.error('Falta el número de mesa.')
    if (orderForm.tipo !== 'SALA' && !orderForm.customer_nombre.trim()) return toast.error('Falta el nombre del cliente.')
    setReview({
      ...voice, draft: {
        ...voice.draft, name: orderForm.customer_nombre.trim(), tipo: orderForm.tipo,
        mesa: orderForm.tipo === 'SALA' ? orderForm.mesa.trim() : '',
        note: orderForm.nota_cocina.trim(), lines: voiceLines
      }
    })
  }

  // Función para abrir dialog de agregar más items a pedido entregado
  const openAddItemsDialog = (order) => {
    setAddingToOrder(order)
    setCart([])
    setAddItemsDialogOpen(true)
  }

  // Función para agregar más items a un pedido existente (entregado)
  const handleAddItemsToOrder = async () => {
    if (!addingToOrder || cart.length === 0) {
      toast.error('Agrega productos al carrito')
      return
    }

    try {
      // Crear nuevos order_items con marca de "adicional" en el nombre
      const orderItems = cart.map(item => ({
        order_id: addingToOrder.id,
        menu_item_id: item.id,
        nombre_item_snapshot: formatOrderItemSnapshot(item, { nuevo: true }), // Marcar como nuevo con emoji
        precio_unitario: parseFloat(item.precio_base),
        cantidad: item.cantidad,
        total_item: parseFloat(item.precio_base) * item.cantidad
      }))

      const { error: itemsError } = await supabase
        .from('order_items')
        .insert(orderItems)

      if (itemsError) {
        console.error('Error insertando items:', itemsError)
        throw itemsError
      }

      // Calcular nuevo total
      const newItemsTotal = cart.reduce((sum, item) => sum + (parseFloat(item.precio_base) * item.cantidad), 0)
      const currentTotal = parseFloat(addingToOrder.total) || 0
      const newTotal = currentTotal + newItemsTotal

      // Al agregar productos, el pedido vuelve a preparación; PENDIENTE es solo para Cobros.
      const { error: updateError } = await supabase
        .from('orders')
        .update({
          estado: 'NUEVO',
          total: newTotal,
          subtotal: newTotal
        })
        .eq('id', addingToOrder.id)

      if (updateError) {
        console.error('Error actualizando pedido:', updateError)
        throw updateError
      }

      // Reproducir sonido de nuevo pedido
      playNotificationSound()

      toast.success('Productos agregados al pedido. El pedido volvió a preparación.')
      setAddItemsDialogOpen(false)
      setAddingToOrder(null)
      setCart([])
      loadOrders()
    } catch (error) {
      console.error('Error agregando items:', error)
      toast.error('Error al agregar productos al pedido: ' + (error.message || 'Error desconocido'))
    }
  }

  if (authLoading || !user) {
    return <div className="flex items-center justify-center min-h-screen">Cargando...</div>
  }

  const voiceLines = voice && !cuentasSeparadas
    ? cart.map(({ id, cantidad, para_llevar }) => ({ id, cantidad, para_llevar: !!para_llevar }))
    : []
  let priced, voiceWarning
  if (voiceLines.length) {
    try {
      priced = quote(voiceLines, voice.menu, voice.promos)
    } catch (e) {
      voiceWarning = e.message
    }
  }
  if (unresolved.length) voiceWarning = 'Elegí o descartá los productos pendientes antes de continuar.'
  const related=voice && !orderForm.customer_id && clean(orderForm.customer_nombre).length>=3
    ? customers.filter(c=>matchName({customer_nombre:c.nombre},orderForm.customer_nombre,true)).slice(0,4):[]
  const term = clean(searchTerm)
  const filteredProducts = (voice?.menu || products).filter(p => {
    // Si hay búsqueda, mostrar resultados sin importar categoría
    if (term) {
      return clean(p.nombre).includes(term)
    }
    if (!selectedCategory) return createDialogOpen
    return p.category_id === selectedCategory
  })

  const filterOrders = (orderList, searchValue) => {
    const normalizedSearch = searchValue.trim().toLocaleLowerCase()
    if (!normalizedSearch) return orderList

    return orderList.filter((order) => {
      const customerName = order.customers?.nombre || order.customer_nombre || ''
      const table = order.mesa ? String(order.mesa) : ''
      return customerName.toLocaleLowerCase().includes(normalizedSearch) || table.toLocaleLowerCase().includes(normalizedSearch)
    })
  }

  const filteredEnProceso = filterOrders(orders.enProceso, searchEnProceso)
  const filteredEntregados = filterOrders(orders.entregados, searchEntregados)

  const estadoColors = {
    PENDIENTE: 'bg-orange-500',
    NUEVO: 'bg-blue-500',
    PREPARANDO: 'bg-yellow-500',
    LISTO: 'bg-green-500',
    ENTREGADO: 'bg-purple-500',
    PAGADO: 'bg-gray-500'
  }

  return (
    <div className="flex min-h-screen bg-gray-50">
      <Sidebar />
      <div className="flex-1 overflow-auto">
      <div className="container mx-auto px-4 py-2">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-lg font-bold leading-tight text-gray-800 sm:text-xl">Gestión de Pedidos</h1>
          <div className="flex items-center gap-2">
            {/* Toggle de sonido */}
            <div className="flex h-9 items-center rounded-lg border bg-white px-2">
              <button onClick={toggleSound} className="flex items-center gap-1.5">
                {soundEnabled ? (
                  <Volume2 className="h-4 w-4 text-green-600" />
                ) : (
                  <VolumeX className="h-4 w-4 text-gray-400" />
                )}
                <span className="text-xs sm:text-sm">{soundEnabled ? 'Sonido ON' : 'Sonido OFF'}</span>
              </button>
            </div>
            <Button
              className="h-11 px-5 text-base hover:opacity-90"
              style={{ backgroundColor: themeColors.secondary }}
              onClick={() => openCreateDialog()}
            >
              <Plus className="mr-2 h-4 w-4" /> Nuevo Pedido
            </Button>
          </div>
        </div>

        {restaurant?.id && <ReporteVoz local={restaurant.id} refresh={loadOrders}/>}
        <AvisosSalon local={restaurant?.id} sound={soundEnabled} charge={setPaymentOrderId} refresh={loadOrders}/>
        <div className="grid grid-cols-1 gap-6 items-start md:grid-cols-2">
          <section className="min-w-0">
            <div className="mb-2 flex items-center justify-between border-b pb-1.5">
              <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-800">
                <span>🔥 En Proceso</span>
                <Badge style={{ backgroundColor: themeColors.secondary }}>{orders.enProceso.length}</Badge>
              </h2>
            </div>
            <div className="relative mb-2">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <Input
                value={searchEnProceso}
                onChange={(event) => setSearchEnProceso(event.target.value)}
                placeholder="Buscar por cliente o mesa..."
                className="h-8 bg-white pl-9 text-sm"
              />
            </div>
            <div className={orderGrid}>
              {filteredEnProceso.map(order => (
                <Card key={order.id} className={`min-w-0 ${order.estado === 'NUEVO' ? 'border border-blue-400' : order.estado === 'LISTO' ? 'border border-green-400' : 'border border-yellow-400'} ${order.origen === 'DIGITAL' ? 'ring-1 ring-purple-400' : ''}`}>
                  <CardHeader className={`p-3 pb-2 ${order.estado === 'NUEVO' ? 'bg-blue-50' : order.estado === 'LISTO' ? 'bg-green-50' : 'bg-yellow-50'}`}>
                    <div className="flex flex-wrap items-start justify-between gap-1">
                      <div className="min-w-0 flex-1">
                        <CardTitle className="text-base flex flex-wrap items-center gap-y-1 break-words">
                          {order.customers?.nombre || order.customer_nombre || 'Cliente sin nombre'}
                          {isOrderMarkedPaid(order) && (
                            <Badge className="ml-2 bg-green-600 text-xs">✓ {paidOrderLabel(order.metodo_pago)}</Badge>
                          )}
                          {order.origen === 'DIGITAL' && (
                            <Badge className="ml-2 bg-purple-500 text-xs">📱 Cliente</Badge>
                          )}
                        </CardTitle>
                        <p className="text-xs text-gray-600 mt-1">
                          {order.tipo}{order.mesa ? ` · Mesa ${order.mesa}` : ''}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <Badge className={`${estadoColors[order.estado]} text-[10px]`}>{order.estado}</Badge>
                        <div>
                          <OrderTimer
                            createdAt={order.created_at}
                            estado={order.estado}
                            tiempoInicio={order.tiempo_inicio_preparacion}
                            tiempoListo={order.tiempo_listo}
                          />
                        </div>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="p-3 pt-0">
                    <div className="space-y-1.5 text-sm">
                      {order.nota_cliente && (
                        <div className="bg-gray-100 p-1.5 rounded text-xs">
                          <span className="font-semibold">Nota:</span> {order.nota_cliente}
                        </div>
                      )}
                      {order.nota_cocina && (
                        <div className="bg-orange-100 p-1.5 rounded text-xs border border-orange-300">
                          <span className="font-semibold text-orange-700">🔔 Cocina:</span>
                          <span className="text-orange-800">{order.nota_cocina}</span>
                        </div>
                      )}
                      <div className="border-t pt-1.5 mt-1.5">
                        <p className="font-semibold mb-0.5 text-xs">Items:</p>
                        <div className="max-h-28 overflow-y-auto pr-1">
                        {order.order_items?.map(item => {
                          const esNuevo = item.nombre_item_snapshot?.startsWith('🆕') || item.es_adicional
                          const paraLlevar = isTakeawayItem(item)
                          return (
                            <div key={item.id} className={`flex justify-between gap-2 text-xs py-0.5 ${paraLlevar ? 'bg-amber-100 px-1.5 rounded border-l-4 border-amber-500 my-0.5' : esNuevo ? 'bg-green-100 px-1.5 rounded border-l-4 border-green-500 my-0.5' : ''}`}>
                              <span className={`min-w-0 flex-1 break-words ${paraLlevar ? 'font-bold text-amber-800' : esNuevo ? 'font-bold text-green-700' : ''}`}>
                                {item.cantidad}x {getDisplayItemName(item.nombre_item_snapshot)}
                                {paraLlevar && <Badge className="ml-2 bg-amber-500 text-[10px]">PARA LLEVAR</Badge>}
                              </span>
                              <span className={`shrink-0 ${paraLlevar ? 'font-bold text-amber-800' : esNuevo ? 'font-bold text-green-700' : ''}`}>
                                {formatCurrency(item.precio_unitario * item.cantidad)}
                              </span>
                            </div>
                          )
                        })}
                        </div>
                      </div>
                      <div className="border-t pt-1.5 mt-1.5 flex flex-wrap justify-between gap-1 font-bold text-base">
                        <span>Total:</span>
                        <span className="text-orange-600">{formatCurrency(order.total)}</span>
                      </div>

                      {/* Botones de acción */}
                      <div className="flex flex-col space-y-1.5 mt-2">
                        <div className="flex flex-wrap gap-1.5">
                          <Button size="sm" variant="outline" className="flex-1" onClick={() => openEditOrder(order)}>
                            <Edit className="h-4 w-4 mr-1" /> Editar
                          </Button>
                          {paidMethodSelector(order)}
                          <Button size="sm" variant="destructive" onClick={() => handleEliminarPedido(order.id)}>
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>

                        {order.estado === 'NUEVO' && (
                          <Button
                            size="sm"
                            className="w-full bg-yellow-500 hover:bg-yellow-600 text-white"
                            onClick={() => handleIniciarPreparacion(order.id)}
                          >
                            <Play className="h-4 w-4 mr-1" /> Iniciar Preparación
                          </Button>
                        )}

                        {(order.estado === 'PREPARANDO' || order.estado === 'LISTO') && (
                          <Button
                            size="sm"
                            className="w-full bg-green-500 hover:bg-green-600 text-white"
                            onClick={() => handleMarcarListo(order.id)}
                          >
                            <CheckCircle className="h-4 w-4 mr-1" /> Marcar Entregado
                          </Button>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
              {filteredEnProceso.length === 0 && (
                <div className="col-span-full text-center py-12 text-gray-500">
                  {searchEnProceso ? 'No se encontraron pedidos en proceso' : 'No hay pedidos en proceso'}
                </div>
              )}
            </div>
          </section>

          <section className="min-w-0">
            <div className="mb-2 flex items-center justify-between border-b pb-1.5">
              <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-800">
                <span>✅ Entregados</span>
                <Badge className="bg-green-500">{orders.entregados.length}</Badge>
              </h2>
            </div>
            <div className="relative mb-2">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <Input
                value={searchEntregados}
                onChange={(event) => setSearchEntregados(event.target.value)}
                placeholder="Buscar por cliente o mesa..."
                className="h-8 bg-white pl-9 text-sm"
              />
            </div>
            <div className={orderGrid}>
              {filteredEntregados.map(order => (
                <Card key={order.id} className="min-w-0 border border-purple-200 hover:border-purple-400 transition-all">
                  <CardHeader className="bg-purple-50 p-3 pb-2">
                    <div className="flex flex-wrap items-start justify-between gap-1">
                      <div className="min-w-0 flex-1">
                        <CardTitle className="text-base flex flex-wrap items-center gap-y-1 break-words">
                          {order.customers?.nombre || order.customer_nombre || 'Cliente sin nombre'}
                          {isOrderMarkedPaid(order) && (
                            <Badge className="ml-2 bg-green-600 text-xs">✓ {paidOrderLabel(order.metodo_pago)}</Badge>
                          )}
                          {order.origen === 'DIGITAL' && (
                            <Badge className="ml-2 bg-purple-500 text-xs">📱 Cliente</Badge>
                          )}
                        </CardTitle>
                        <p className="text-xs text-gray-600 mt-1">
                          {order.tipo}{order.mesa ? ` · Mesa ${order.mesa}` : ''}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <Badge className="bg-purple-500 text-[10px]">ENTREGADO</Badge>
                        <div>
                          <OrderTimer
                            createdAt={order.created_at}
                            estado={order.estado}
                            tiempoInicio={order.tiempo_inicio_preparacion}
                            tiempoListo={order.tiempo_listo}
                          />
                        </div>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="p-3 pt-0">
                    <div className="space-y-1.5 text-sm">
                      <div className="border-t pt-1.5 mt-1.5">
                        <p className="font-semibold mb-0.5 text-xs">Items:</p>
                        <div className="max-h-28 overflow-y-auto pr-1">
                        {order.order_items?.map(item => {
                          const paraLlevar = isTakeawayItem(item)
                          return (
                          <div key={item.id} className={`flex justify-between gap-2 text-xs py-0.5 ${paraLlevar ? 'bg-amber-100 px-1.5 rounded border-l-4 border-amber-500 my-0.5' : ''}`}>
                            <span className={`min-w-0 flex-1 break-words ${paraLlevar ? 'font-bold text-amber-800' : ''}`}>
                              {item.cantidad}x {getDisplayItemName(item.nombre_item_snapshot)}
                              {paraLlevar && <Badge className="ml-2 bg-amber-500 text-[10px]">PARA LLEVAR</Badge>}
                            </span>
                            <span className="shrink-0">{formatCurrency(item.precio_unitario * item.cantidad)}</span>
                          </div>
                          )
                        })}
                        </div>
                      </div>
                      <div className="border-t pt-1.5 mt-1.5 flex flex-wrap justify-between gap-1 font-bold text-base">
                        <span>Total:</span>
                        <span className="text-orange-600">{formatCurrency(order.total)}</span>
                      </div>

                      {/* Botones de acción para pedidos entregados */}
                      <div className="flex flex-col space-y-1.5 mt-2">
                        <Button
                          size="sm"
                          className="w-full bg-orange-500 hover:bg-orange-600 text-white"
                          onClick={() => setPaymentOrderId(order.id)}
                        >
                          <CreditCard className="h-4 w-4 mr-1" /> Cobrar
                        </Button>
                        <Button
                          size="sm"
                          className="h-auto min-h-9 w-full whitespace-normal bg-purple-500 py-1.5 text-white hover:bg-purple-600"
                          onClick={() => openAddItemsDialog(order)}
                        >
                          <Plus className="h-4 w-4 mr-1" /> Agregar más productos
                        </Button>
                        <div className="flex flex-wrap gap-1.5">
                          <Button size="sm" variant="outline" className="flex-1" onClick={() => openEditOrder(order)}>
                            <Edit className="h-4 w-4 mr-1" /> Editar
                          </Button>
                          {paidMethodSelector(order)}
                          <Button size="sm" variant="destructive" onClick={() => handleEliminarPedido(order.id)}>
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
              {filteredEntregados.length === 0 && (
                <div className="col-span-full text-center py-12 text-gray-500">
                  {searchEntregados ? 'No se encontraron pedidos entregados' : 'No hay pedidos entregados'}
                </div>
              )}
            </div>

            {(orders.enProceso.length + orders.entregados.length) === 0 && (
              <Card>
                <CardContent className="py-12 text-center">
                  <ShoppingCart className="h-12 w-12 text-gray-400 mx-auto mb-3" />
                  <p className="text-gray-600">No hay pedidos en los últimos 2 días</p>
                </CardContent>
              </Card>
            )}
          </section>
        </div>

        {/* Dialog Crear Pedido */}
        {review && voice?.local === restaurant?.id && voice?.userId === user.id && (
          <ConfirmarPedidoVoz
            key={review.key}
            data={review}
            local={restaurant.id}
            edit={() => setReview(null)}
            close={() => { setCreateDialogOpen(false); resetForm() }}
            refresh={loadOrders}
          />
        )}
        <Dialog open={createDialogOpen && !review} onOpenChange={(open) => {
          setCreateDialogOpen(open)
          if (!open) resetForm()
        }}>
          <DialogContent onOpenAutoFocus={(e) => { if (voice || window.innerWidth < 1024) e.preventDefault() }}
            onInteractOutside={(e) => { if (voice) e.preventDefault() }}
            className="max-w-6xl w-full h-[94dvh] lg:h-[90dvh] p-0 flex flex-col gap-0 overflow-hidden">
            <DialogHeader className="px-4 sm:px-6 pt-4 sm:pt-6 pb-3 border-b shrink-0">
              <DialogTitle>Nuevo Pedido</DialogTitle>
              <DialogDescription className="sr-only">Agregá productos y revisá el carrito antes de enviar a cocina.</DialogDescription>
              {voice && (
                <p className="text-xs text-slate-600 text-left pr-5 line-clamp-2" title={voice.input}>
                  <b className="text-orange-700">Borrador de voz · Sin enviar</b> {voice.input}
                </p>
              )}
              <div className="grid grid-cols-2 gap-2 lg:hidden pt-2">
                <Button variant={showCart ? 'outline' : 'default'} onClick={() => setShowCart(false)}>Productos</Button>
                <Button variant={showCart ? 'default' : 'outline'} onClick={() => setShowCart(true)}>
                  Carrito ({getCurrentCartItems().reduce((n, i) => n + i.cantidad, 0)}){unresolved.length ? ' · Revisar' : ''}
                </Button>
              </div>
            </DialogHeader>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 min-h-0 flex-1 overflow-hidden p-4 sm:p-6" style={{WebkitOverflowScrolling: 'touch', overscrollBehavior: 'contain'}}>
              {/* Productos */}
              <div className={`lg:col-span-2 min-w-0 overflow-y-auto lg:block ${showCart ? 'hidden' : ''}`}>
                <div className="space-y-3">
                  <div className="sticky top-0 z-10 bg-background pb-2 flex gap-2">
                    <Input
                      placeholder="Buscar producto..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      className="flex-1 min-w-0"
                    />
                    <Select value={selectedCategory || 'all'} onValueChange={(val) => { setSelectedCategory(val === 'all' ? null : val); setSearchTerm('') }}>
                      <SelectTrigger className="w-2/5 sm:w-[200px]">
                        <SelectValue placeholder="Categoría" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">Todas</SelectItem>
                        {categories.map(cat => (
                          <SelectItem key={cat.id} value={cat.id}>{cat.nombre}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {!filteredProducts.length && <p className="col-span-2 text-sm text-slate-500">Sin productos para mostrar.</p>}
                    {filteredProducts.map(product => {
                      const promoInfo = getDiscountedPrice(product)
                      return (
                        <Card key={product.id} role="button" tabIndex={0} aria-label={`Agregar ${product.nombre}`} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); addToCart(product) } }} className={`cursor-pointer break-words min-w-0 hover:shadow-md transition-shadow ${promoInfo ? 'border-green-300 bg-green-50/30' : ''}`} onClick={() => addToCart(product)}>
                          <CardContent className="p-3">
                            <div className="flex items-start justify-between">
                              <div className="flex-1 min-w-0">
                                <h4 className="font-semibold text-sm">{product.nombre}</h4>
                                {promoInfo ? (
                                  <div className="mt-1">
                                    <span className="text-xs text-gray-400 line-through mr-2">{formatCurrency(promoInfo.precioOriginal)}</span>
                                    <span className="text-lg font-bold text-green-600">{formatCurrency(promoInfo.precioFinal)}</span>
                                    <span className="ml-1 text-xs bg-green-500 text-white px-1.5 py-0.5 rounded">{promoInfo.tipo === '2x1' ? '2x1' : `-${promoInfo.descuento}%`}</span>
                                  </div>
                                ) : (
                                  <p className="text-lg font-bold text-orange-600 mt-1">{formatCurrency(product.precio_base)}</p>
                                )}
                              </div>
                              <Plus className="h-5 w-5 text-orange-500" />
                            </div>
                          </CardContent>
                        </Card>
                      )
                    })}
                  </div>
                </div>
              </div>

              {/* Carrito */}
              <div className={`lg:border-l lg:pl-4 min-w-0 overflow-y-auto pr-1 lg:block ${showCart ? '' : 'hidden'}`}>
                {/* Header del carrito con botón de cuentas separadas */}
                <div className="flex flex-wrap gap-2 items-center justify-between mb-3">
                  <h3 className="font-bold text-lg flex items-center">
                    <ShoppingCart className="mr-2 h-5 w-5" />
                    {cuentasSeparadas ? 'Cuentas Separadas' : `Carrito (${cart.length})`}
                  </h3>
                  {!cuentasSeparadas ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={iniciarCuentasSeparadas}
                      className="text-xs"
                    >
                      <Users className="h-4 w-4 mr-1" /> Separar Cuentas
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={cancelarCuentasSeparadas}
                      className="text-xs text-red-600 border-red-300"
                    >
                      <X className="h-4 w-4 mr-1" /> Cancelar
                    </Button>
                  )}
                </div>

                {/* Pestañas de cuentas separadas */}
                {cuentasSeparadas && cuentas.length > 0 && (
                  <div className="mb-3">
                    <div className="flex flex-wrap gap-1 mb-2">
                      {cuentas.map((cuenta, index) => (
                        <button
                          key={index}
                          onClick={() => setCuentaActiva(index)}
                          className={`px-3 py-1 rounded-full text-xs font-medium transition-all flex items-center gap-1 ${
                            cuentaActiva === index
                              ? 'text-white'
                              : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                          }`}
                          style={cuentaActiva === index ? { backgroundColor: themeColors.secondary } : {}}
                        >
                          {cuenta.nombre}
                          <span className="bg-white/30 px-1.5 rounded-full">
                            {cuenta.productos.length}
                          </span>
                          {cuentas.length > 1 && (
                            <span
                              onClick={(e) => { e.stopPropagation(); eliminarCuenta(index) }}
                              className="ml-1 hover:bg-red-500 hover:text-white rounded-full p-0.5"
                            >
                              <X className="h-3 w-3" />
                            </span>
                          )}
                        </button>
                      ))}
                      <button
                        onClick={agregarNuevaCuenta}
                        className="px-3 py-1 rounded-full text-xs font-medium bg-green-100 text-green-700 hover:bg-green-200 flex items-center"
                      >
                        <UserPlus className="h-3 w-3 mr-1" /> Agregar
                      </button>
                    </div>
                    <div className="text-xs text-gray-500 flex justify-between">
                      <span>Mesa: {orderForm.mesa || '(sin asignar)'}</span>
                      <span className="font-medium">Total General: {formatCurrency(calculateTotalGeneral())}</span>
                    </div>
                  </div>
                )}

                {unresolved.map((line, i) => {
                  const candidates = choices(line.term, voice.menu)
                  const options = candidates.length ? candidates.map(c => voice.menu.find(p => p.id === c.id)) : voice.menu
                  return (
                    <div key={i} className="mb-2 p-2 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-950">
                      <div className="flex items-center justify-between gap-2">
                        <b>{line.cantidad} × {line.term || 'Sin identificar'}</b>
                        <button className="underline py-1" onClick={() => resolveLine(i)}>Descartar</button>
                      </div>
                      <select className="mt-1 w-full rounded-md p-2 border bg-white" aria-label={`Elegir ${line.term}`}
                        value="" onChange={e => resolveLine(i, voice.menu.find(p => p.id === e.target.value))}>
                        <option disabled value="">Elegí el producto</option>
                        {options.map(p => <option value={p.id} key={p.id}>{p.nombre} · {formatCurrency(p.precio_base)}</option>)}
                      </select>
                    </div>
                  )
                })}
                {/* Lista de productos del carrito actual */}
                <div className="space-y-2 mb-4 max-h-[200px] overflow-y-auto">
                  {getCurrentCartItems().map(item => (
                    <div key={item.id} className={`p-2 rounded-lg border ${isTakeawayItem(item) ? 'bg-amber-50 border-amber-300' : 'bg-gray-50 border-transparent'}`}>
                      <div className="flex items-start justify-between mb-2">
                        <div>
                          <span className="text-sm font-medium">{item.nombre}</span>
                          {isTakeawayItem(item) && (
                            <Badge className="ml-2 bg-amber-500 text-[10px]">PARA LLEVAR</Badge>
                          )}
                          {item.tiene_promo && (
                            <span className="ml-2 text-xs bg-green-100 text-green-700 px-1.5 py-0.5 rounded">
                              {item.promo_tipo === '2x1' ? '2x1' : `-${item.promo_descuento}%`}
                            </span>
                          )}
                        </div>
                        <button onClick={() => removeFromCart(item.id)} aria-label={`Quitar ${item.nombre}`} className="text-red-500">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center space-x-2">
                          <Button size="sm" variant="outline" aria-label={`Restar ${item.nombre}`} onClick={() => updateCartQuantity(item.id, -1)}>
                            <Minus className="h-3 w-3" />
                          </Button>
                          <span className="font-bold w-8 text-center">{item.cantidad}</span>
                          <Button size="sm" variant="outline" aria-label={`Sumar ${item.nombre}`} onClick={() => updateCartQuantity(item.id, 1)}>
                            <Plus className="h-3 w-3" />
                          </Button>
                        </div>
                        <div className="text-right">
                          {item.tiene_promo && item.precio_original && (
                            <span className="text-xs text-gray-400 line-through mr-2">
                              {formatCurrency(parseFloat(item.precio_original) * item.cantidad)}
                            </span>
                          )}
                          <span className="font-bold" style={{ color: item.tiene_promo ? '#16a34a' : themeColors.secondary }}>
                            {formatCurrency(priced
                              ? priced.items.filter(p => p.id === item.id).reduce((n, p) => n + p.precio * p.cantidad, 0)
                              : parseFloat(item.precio_base) * item.cantidad)}
                          </span>
                        </div>
                        <Button
                          size="sm"
                          variant={isTakeawayItem(item) ? 'default' : 'outline'}
                          className={isTakeawayItem(item) ? 'bg-amber-500 hover:bg-amber-600 text-white' : 'border-amber-300 text-amber-700 hover:bg-amber-50'}
                          aria-pressed={isTakeawayItem(item)} onClick={() => toggleCartItemTakeaway(item.id)}
                        >
                          Para llevar
                        </Button>
                      </div>
                    </div>
                  ))}
                  {getCurrentCartItems().length === 0 && (
                    <div className="text-center text-gray-400 py-4">
                      {cuentasSeparadas ? `No hay productos en la cuenta de ${cuentas[cuentaActiva]?.nombre || ''}` : 'Carrito vacío'}
                    </div>
                  )}
                </div>

                <div className="border-t pt-3 space-y-3">
                  <div className="space-y-2">
                    <Label>Tipo de Pedido</Label>
                    <Select value={orderForm.tipo} onValueChange={(val) => setOrderForm({...orderForm, tipo: val})}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="SALA">Sala</SelectItem>
                        <SelectItem value="PARA_LLEVAR">Para Llevar</SelectItem>
                        <SelectItem value="DELIVERY">Delivery</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {orderForm.tipo === 'SALA' && (
                    <div className="space-y-2">
                      <Label>Mesa *</Label>
                      <Input maxLength={voice ? 32 : undefined} value={orderForm.mesa} onChange={(e) => setOrderForm({...orderForm, mesa: e.target.value})} placeholder="Ej: 5" />
                    </div>
                  )}

                  <div className="space-y-2">
                    <Label>{voice && orderForm.tipo !== 'SALA' ? 'Cliente *' : 'Cliente (opcional)'}</Label>
                    <CustomerSearchInput
                      restaurantId={restaurant?.id}
                      value={orderForm.customer_nombre}
                      onChange={handleOrderCustomerChange}
                      onSelect={handleOrderCustomerSelect}
                      searchBy="all"
                      placeholder="Escribir o buscar cliente..."
                    />
                    {related.length>0&&<div className="rounded-lg bg-slate-50 p-2 text-sm">
                      <p>¿Es alguno de estos clientes?</p>
                      {related.map(c=><button type="button" key={c.id} onClick={()=>handleOrderCustomerSelect(c)} className="block py-2 text-orange-700 underline">{c.nombre}</button>)}
                    </div>}
                    <p className="text-xs text-gray-500">
                      Escribí el nombre libremente o elegí un cliente registrado para cargar sus datos.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <Label>Notas para cocina</Label>
                    <Textarea maxLength={voice ? 180 : undefined} value={orderForm.nota_cocina} onChange={(e) => setOrderForm({...orderForm, nota_cocina: e.target.value})} rows={2} />
                  </div>

                  {voice && !cuentasSeparadas && (
                    <div className="space-y-2 text-sm">
                      <label className="block font-medium">Estado inicial
                        <select className="mt-1 block w-full rounded-md border p-2 bg-background"
                          value={voice.draft.estado} onChange={e => changeVoice({ estado: e.target.value })}>
                          <option value="NUEVO">Nuevo</option>
                          <option value="PREPARANDO">En preparación</option>
                        </select>
                      </label>
                      {voice.cash ? (
                        <label className="block font-medium">Pago
                          <select className="mt-1 block w-full rounded-md border p-2 bg-background"
                            value={voice.draft.method} onChange={e => changeVoice({ method: e.target.value, unclear: false })}>
                            <option value="">Pendiente de cobro</option>
                            {Object.entries(methods).map(([k, v]) => <option value={k} key={k}>Ya pagó · {v}</option>)}
                          </select>
                        </label>
                      ) : <p>Solo caja puede registrar el pago.</p>}
                      {voice.cash && voice.draft.unclear && <p className="text-amber-800">Revisá el medio de pago.</p>}
                      {voiceWarning && <p role="alert" className="text-amber-800">{voiceWarning}</p>}
                    </div>
                  )}
                  {/* Resumen de cuentas separadas */}
                  {cuentasSeparadas && cuentas.length > 0 && (
                    <div className="bg-blue-50 p-3 rounded-lg mb-3">
                      <h4 className="text-sm font-medium text-blue-800 mb-2">Resumen de cuentas:</h4>
                      {cuentas.map((cuenta, i) => (
                        <div key={i} className="flex justify-between text-sm">
                          <span>{cuenta.nombre}</span>
                          <span className="font-medium">
                            {cuenta.productos.length} items - {formatCurrency(calculateTotalCuenta(cuenta))}
                          </span>
                        </div>
                      ))}
                      <div className="border-t border-blue-200 mt-2 pt-2 flex justify-between font-bold text-blue-800">
                        <span>Total General:</span>
                        <span>{formatCurrency(calculateTotalGeneral())}</span>
                      </div>
                    </div>
                  )}
                  <div className="sticky bottom-0 space-y-2 bg-background pt-2 pb-1 border-t">
                    <div className="py-1.5 px-2 rounded-lg" style={{ backgroundColor: `${themeColors.secondary}15` }}>
                      <div className="flex justify-between items-center">
                        <span className="font-bold text-lg">TOTAL:</span>
                        <span className="font-bold text-xl" style={{ color: themeColors.secondary }}>
                          {formatCurrency(cuentasSeparadas ? calculateTotalGeneral() : priced?.total ?? calculateTotal())}
                        </span>
                      </div>
                    </div>
                    <Button
                      className="w-full hover:opacity-90"
                      style={{ backgroundColor: themeColors.secondary }}
                      onClick={voice && !cuentasSeparadas ? reviewOrder : handleCreateOrder}
                      disabled={cuentasSeparadas ? !cuentas.some(c => c.productos.length > 0) : cart.length === 0 || !!voiceWarning}
                    >
                      {cuentasSeparadas
                        ? `Crear ${cuentas.filter(c => c.productos.length > 0).length} Pedidos Separados`
                        : voice ? 'Revisar total' : 'Crear Pedido'
                      }
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Dialog de Edición */}
        <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
          <DialogContent className="max-w-6xl w-full max-h-[95vh] sm:max-h-[90vh] p-0 flex flex-col">
            <DialogHeader className="px-4 sm:px-6 pt-4 sm:pt-6 pb-3 border-b shrink-0">
              <DialogTitle>Editar Pedido #{editingOrder?.id?.slice(0, 8)}</DialogTitle>
            </DialogHeader>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 overflow-y-scroll p-4 sm:p-6" style={{WebkitOverflowScrolling: 'touch', overscrollBehavior: 'contain'}}>
              {/* Productos */}
              <div className="lg:col-span-2 space-y-4">
                <div className="space-y-3">
                  <div className="flex space-x-2">
                    <Input
                      placeholder="Buscar producto..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      className="flex-1"
                    />
                    <Select value={selectedCategory || 'all'} onValueChange={(val) => setSelectedCategory(val === 'all' ? null : val)}>
                      <SelectTrigger className="w-[200px]">
                        <SelectValue placeholder="Categoría" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">Todas</SelectItem>
                        {categories.map(cat => (
                          <SelectItem key={cat.id} value={cat.id}>{cat.nombre}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {filteredProducts.map(product => {
                      const promoInfo = getDiscountedPrice(product)
                      return (
                        <Card key={product.id} className={`cursor-pointer hover:shadow-md transition-shadow ${promoInfo ? 'border-green-300 bg-green-50/30' : ''}`} onClick={() => addToCart(product)}>
                          <CardContent className="p-3">
                            <div className="flex items-start justify-between">
                              <div className="flex-1">
                                <h4 className="font-semibold text-sm">{product.nombre}</h4>
                                {promoInfo ? (
                                  <div className="mt-1">
                                    <span className="text-xs text-gray-400 line-through mr-2">{formatCurrency(promoInfo.precioOriginal)}</span>
                                    <span className="text-lg font-bold text-green-600">{formatCurrency(promoInfo.precioFinal)}</span>
                                    <span className="ml-1 text-xs bg-green-500 text-white px-1.5 py-0.5 rounded">-{promoInfo.descuento}%</span>
                                  </div>
                                ) : (
                                  <p className="text-lg font-bold text-orange-600 mt-1">{formatCurrency(product.precio_base)}</p>
                                )}
                              </div>
                              <Plus className="h-5 w-5 text-orange-500" />
                            </div>
                          </CardContent>
                        </Card>
                      )
                    })}
                  </div>
                </div>
              </div>

              {/* Carrito */}
              <div className="lg:border-l lg:pl-4 flex flex-col mt-4 lg:mt-0">
                <h3 className="font-bold text-lg mb-3 flex items-center">
                  <ShoppingCart className="mr-2 h-5 w-5" /> Carrito ({cart.length})
                </h3>

                <div className="space-y-2 mb-4">
                  {cart.map(item => (
                    <div key={item.id} className={`p-2 rounded-lg border ${isTakeawayItem(item) ? 'bg-amber-50 border-amber-300' : 'bg-gray-50 border-transparent'}`}>
                      <div className="flex items-start justify-between mb-2">
                        <span className="font-medium text-sm">
                          {item.nombre}
                          {isTakeawayItem(item) && (
                            <Badge className="ml-2 bg-amber-500 text-[10px]">PARA LLEVAR</Badge>
                          )}
                        </span>
                        <Button size="sm" variant="ghost" onClick={() => removeFromCart(item.id)}>
                          <Trash2 className="h-4 w-4 text-red-500" />
                        </Button>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center space-x-2">
                          <Button size="sm" variant="outline" onClick={() => updateCartQuantity(item.id, -1)}>
                            <Minus className="h-3 w-3" />
                          </Button>
                          <span className="font-bold">{item.cantidad}</span>
                          <Button size="sm" variant="outline" onClick={() => updateCartQuantity(item.id, 1)}>
                            <Plus className="h-3 w-3" />
                          </Button>
                        </div>
                        <span className="font-bold text-orange-600">{formatCurrency(parseFloat(item.precio_base) * item.cantidad)}</span>
                        <Button
                          size="sm"
                          variant={isTakeawayItem(item) ? 'default' : 'outline'}
                          className={isTakeawayItem(item) ? 'bg-amber-500 hover:bg-amber-600 text-white' : 'border-amber-300 text-amber-700 hover:bg-amber-50'}
                          onClick={() => toggleCartItemTakeaway(item.id)}
                        >
                          Para llevar
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="space-y-3">
                  <div className="space-y-2">
                    <Label>Tipo de Pedido</Label>
                    <Select value={orderForm.tipo} onValueChange={(val) => setOrderForm({...orderForm, tipo: val})}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="SALA">Sala</SelectItem>
                        <SelectItem value="DELIVERY">Delivery</SelectItem>
                        <SelectItem value="RECOGER">Para Recoger</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {orderForm.tipo === 'SALA' && (
                    <div className="space-y-2">
                      <Label>Mesa</Label>
                      <Input value={orderForm.mesa} onChange={(e) => setOrderForm({...orderForm, mesa: e.target.value})} placeholder="Número de mesa" />
                    </div>
                  )}

                  <div className="space-y-2">
                    <Label>Cliente (opcional)</Label>
                    <CustomerSearchInput
                      restaurantId={restaurant?.id}
                      value={orderForm.customer_nombre}
                      onChange={handleOrderCustomerChange}
                      onSelect={handleOrderCustomerSelect}
                      searchBy="all"
                      placeholder="Escribir o buscar cliente..."
                    />
                    <p className="text-xs text-gray-500">
                      Podés cambiar el nombre o seleccionar uno registrado antes de actualizar.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <Label>Notas para cocina</Label>
                    <Textarea value={orderForm.nota_cocina} onChange={(e) => setOrderForm({...orderForm, nota_cocina: e.target.value})} rows={2} />
                  </div>

                  <div className="p-3 rounded-lg" style={{ backgroundColor: `${themeColors.secondary}15` }}>
                    <div className="flex justify-between items-center">
                      <span className="font-bold text-lg">TOTAL:</span>
                      <span className="font-bold text-2xl" style={{ color: themeColors.secondary }}>{formatCurrency(calculateTotal())}</span>
                    </div>
                  </div>

                  <Button
                    className="w-full hover:opacity-90"
                    style={{ backgroundColor: themeColors.secondary }}
                    onClick={handleUpdateOrder}
                    disabled={cart.length === 0}
                  >
                    Actualizar Pedido
                  </Button>
                </div>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Dialog para Agregar Items a Pedido Entregado */}
        <Dialog open={addItemsDialogOpen} onOpenChange={(open) => {
          setAddItemsDialogOpen(open)
          if (!open) {
            setAddingToOrder(null)
            setCart([])
          }
        }}>
          <DialogContent className="max-w-6xl w-full max-h-[95vh] sm:max-h-[90vh] p-0 flex flex-col">
            <DialogHeader className="px-4 sm:px-6 pt-4 sm:pt-6 pb-3 border-b shrink-0 bg-purple-50">
              <DialogTitle className="flex items-center">
                <Plus className="h-5 w-5 mr-2 text-purple-600" />
                Agregar más productos al Pedido #{addingToOrder?.id?.slice(0, 8)}
              </DialogTitle>
              <p className="text-sm text-purple-600">
                Mesa: {addingToOrder?.mesa} | Total actual: {formatCurrency(addingToOrder?.total || 0)}
              </p>
            </DialogHeader>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 overflow-y-scroll p-4 sm:p-6" style={{WebkitOverflowScrolling: 'touch', overscrollBehavior: 'contain'}}>
              {/* Productos */}
              <div className="lg:col-span-2 space-y-4">
                <div className="space-y-3">
                  <div className="flex space-x-2">
                    <Input
                      placeholder="Buscar producto..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      className="flex-1"
                    />
                    <Select value={selectedCategory || 'all'} onValueChange={(val) => setSelectedCategory(val === 'all' ? null : val)}>
                      <SelectTrigger className="w-[200px]">
                        <SelectValue placeholder="Categoría" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">Todas</SelectItem>
                        {categories.map(cat => (
                          <SelectItem key={cat.id} value={cat.id}>{cat.nombre}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="grid grid-cols-2 gap-2 max-h-[400px] overflow-y-auto">
                    {filteredProducts.map(product => {
                      const promoInfo = getDiscountedPrice(product)
                      return (
                        <Card key={product.id} className={`cursor-pointer hover:shadow-md transition-shadow ${promoInfo ? 'border-green-300 bg-green-50/30' : 'border-purple-100 hover:border-purple-300'}`} onClick={() => addToCart(product)}>
                          <CardContent className="p-3">
                            <div className="flex items-start justify-between">
                              <div className="flex-1">
                                <h4 className="font-semibold text-sm">{product.nombre}</h4>
                                {promoInfo ? (
                                  <div className="mt-1">
                                    <span className="text-xs text-gray-400 line-through mr-2">{formatCurrency(promoInfo.precioOriginal)}</span>
                                    <span className="text-lg font-bold text-green-600">{formatCurrency(promoInfo.precioFinal)}</span>
                                    <span className="ml-1 text-xs bg-green-500 text-white px-1.5 py-0.5 rounded">-{promoInfo.descuento}%</span>
                                  </div>
                                ) : (
                                  <p className="text-lg font-bold text-purple-600 mt-1">{formatCurrency(product.precio_base)}</p>
                                )}
                              </div>
                              <Plus className="h-5 w-5 text-purple-500" />
                            </div>
                          </CardContent>
                        </Card>
                      )
                    })}
                  </div>
                </div>
              </div>

              {/* Carrito de nuevos items */}
              <div className="lg:border-l lg:pl-4 flex flex-col mt-4 lg:mt-0">
                <h3 className="font-bold text-lg mb-3 flex items-center text-purple-700">
                  <ShoppingCart className="mr-2 h-5 w-5" /> Nuevos Items ({cart.length})
                </h3>

                {/* Items actuales del pedido */}
                {addingToOrder?.order_items?.length > 0 && (
                  <div className="mb-4 p-3 bg-gray-50 rounded-lg border">
                    <p className="font-semibold text-sm mb-2 text-gray-600">Items actuales:</p>
                    {addingToOrder.order_items.map(item => (
                      <div key={item.id} className={`flex justify-between gap-2 text-xs py-1 ${isTakeawayItem(item) ? 'bg-amber-100 px-2 rounded border-l-4 border-amber-500 text-amber-800 font-bold my-1' : 'text-gray-500'}`}>
                        <span>
                          {item.cantidad}x {getDisplayItemName(item.nombre_item_snapshot)}
                          {isTakeawayItem(item) && <Badge className="ml-2 bg-amber-500 text-[10px]">PARA LLEVAR</Badge>}
                        </span>
                        <span>{formatCurrency(item.precio_unitario * item.cantidad)}</span>
                      </div>
                    ))}
                    <div className="border-t mt-2 pt-2 flex justify-between font-medium text-sm">
                      <span>Subtotal anterior:</span>
                      <span>{formatCurrency(addingToOrder.total)}</span>
                    </div>
                  </div>
                )}

                {/* Nuevos items */}
                <div className="space-y-2 mb-4 flex-1 overflow-y-auto max-h-[200px]">
                  {cart.length === 0 ? (
                    <div className="text-center py-8 text-gray-400">
                      <ShoppingCart className="h-8 w-8 mx-auto mb-2 opacity-50" />
                      <p className="text-sm">Agrega productos para añadir al pedido</p>
                    </div>
                  ) : (
                    cart.map(item => (
                      <div key={item.id} className={`p-2 rounded-lg border ${isTakeawayItem(item) ? 'bg-amber-50 border-amber-300' : 'bg-purple-50 border-purple-200'}`}>
                        <div className="flex items-start justify-between mb-2">
                          <span className="font-medium text-sm">
                            {item.nombre}
                            {isTakeawayItem(item) && (
                              <Badge className="ml-2 bg-amber-500 text-[10px]">PARA LLEVAR</Badge>
                            )}
                          </span>
                          <button onClick={() => removeFromCart(item.id)} className="text-red-500">
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center space-x-2">
                            <Button size="sm" variant="outline" onClick={() => updateCartQuantity(item.id, -1)}>
                              <Minus className="h-3 w-3" />
                            </Button>
                            <span className="font-bold w-8 text-center">{item.cantidad}</span>
                            <Button size="sm" variant="outline" onClick={() => updateCartQuantity(item.id, 1)}>
                              <Plus className="h-3 w-3" />
                            </Button>
                          </div>
                          <span className="font-bold text-purple-600">{formatCurrency(parseFloat(item.precio_base) * item.cantidad)}</span>
                          <Button
                            size="sm"
                            variant={isTakeawayItem(item) ? 'default' : 'outline'}
                            className={isTakeawayItem(item) ? 'bg-amber-500 hover:bg-amber-600 text-white' : 'border-amber-300 text-amber-700 hover:bg-amber-50'}
                            onClick={() => toggleCartItemTakeaway(item.id)}
                          >
                            Para llevar
                          </Button>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="border-t pt-3 space-y-3">
                  <div className="bg-purple-100 p-3 rounded-lg">
                    <div className="flex justify-between items-center text-sm mb-1">
                      <span>Pedido anterior:</span>
                      <span>{formatCurrency(addingToOrder?.total || 0)}</span>
                    </div>
                    <div className="flex justify-between items-center text-sm mb-2">
                      <span>Nuevos items:</span>
                      <span className="text-purple-600">+ {formatCurrency(calculateTotal())}</span>
                    </div>
                    <div className="border-t border-purple-200 pt-2 flex justify-between items-center">
                      <span className="font-bold text-lg">NUEVO TOTAL:</span>
                      <span className="font-bold text-2xl text-purple-600">
                        {formatCurrency((parseFloat(addingToOrder?.total) || 0) + calculateTotal())}
                      </span>
                    </div>
                  </div>

                  <div className="bg-yellow-50 p-2 rounded-lg border border-yellow-200">
                    <p className="text-xs text-yellow-800">
                      ⚠️ Al agregar productos, el pedido volverá a preparación.
                    </p>
                  </div>

                  <Button
                    className="w-full bg-purple-500 hover:bg-purple-600"
                    onClick={handleAddItemsToOrder}
                    disabled={cart.length === 0}
                  >
                    <Plus className="h-4 w-4 mr-2" />
                    Agregar al Pedido
                  </Button>
                </div>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Dialog para ingresar nombre de cuenta */}
        <Dialog open={nombreCuentaDialog} onOpenChange={setNombreCuentaDialog}>
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle className="flex items-center">
                <Users className="mr-2 h-5 w-5" />
                {cuentas.length === 0 ? 'Crear Primera Cuenta' : 'Nueva Cuenta'}
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <p className="text-sm text-gray-600">
                {cuentas.length === 0
                  ? 'Los productos del carrito irán a esta primera cuenta. Las cuentas se crean como pedidos nuevos, pendientes de cobro.'
                  : 'Ingresa el nombre de la persona para agregar otra cuenta.'}
              </p>
              <div className="space-y-2">
                <Label>Nombre de la persona</Label>
                <Input
                  placeholder="Ej: Juan, María..."
                  value={nuevoNombreCuenta}
                  onChange={(e) => setNuevoNombreCuenta(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && confirmarNuevaCuenta()}
                  autoFocus
                />
              </div>
            </div>
            <div className="flex justify-end space-x-2">
              <Button variant="outline" onClick={() => {
                setNombreCuentaDialog(false)
                if (cuentas.length === 0) {
                  setCuentasSeparadas(false)
                }
              }}>
                Cancelar
              </Button>
              <Button
                onClick={confirmarNuevaCuenta}
                style={{ backgroundColor: themeColors.secondary }}
                className="hover:opacity-90"
              >
                {cuentas.length === 0 ? 'Crear Cuenta' : 'Agregar'}
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        {paymentOrderId && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-3 sm:p-6">
            <div className="relative h-[86vh] w-full max-w-xl overflow-hidden rounded-lg bg-white shadow-2xl">
              <button
                onClick={() => setPaymentOrderId(null)}
                className="absolute right-3 top-3 z-10 rounded-md bg-white/90 p-2 text-gray-600 shadow hover:bg-white hover:text-gray-900"
                title="Cerrar cobro"
                aria-label="Cerrar cobro"
              >
                <X className="h-5 w-5" />
              </button>
              <iframe
                key={paymentOrderId}
                src={`/cobro?pedido=${paymentOrderId}&embed=1`}
                title="Procesar pago"
                className="h-full w-full border-0"
              />
            </div>
          </div>
        )}
        </div>
      </div>
    </div>
  )
}
