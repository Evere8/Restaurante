'use client'
import {ReporteVoz} from '@/components/ConsultaVoz'
import {salon,checkoutDefaults,methods} from '@/lib/salon.mjs'

import { useEffect, useRef, useState } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { useCurrency } from '@/contexts/CurrencyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { checkoutAmounts, collectedAmount, paymentFields, readPaidOrder, roundAmount } from '@/lib/checkoutAmounts.mjs'
import { fetchPaidHistory } from '@/lib/paidHistory.mjs'
import { checkoutPaymentMethods, paidOrderLabel, paymentMethodLabel } from '@/lib/orderPaymentMethods'
import Sidebar from '@/components/Sidebar'
import CustomerSearchInput from '@/components/CustomerSearchInput'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { CreditCard, DollarSign, X, Tag, CheckCircle, FileText, Receipt, Coins, Trash2, Download, Calendar, Clock, Printer, Search } from 'lucide-react'
import { toast } from 'sonner'

const stripNewItemPrefix = (name = '') => name.replace(/^🆕\s*/, '')
const stripTakeawayPrefix = (name = '') => stripNewItemPrefix(name).replace(/^🥡\s*PARA LLEVAR\s*-\s*/i, '')
const isTakeawayItemName = (name = '') => /^🆕\s*🥡\s*PARA LLEVAR\s*-/i.test(name) || /^🥡\s*PARA LLEVAR\s*-/i.test(name)
const getDisplayItemName = (name = '') => stripTakeawayPrefix(name)

export default function CobroPage() {
  const { user, restaurant, loading: authLoading } = useAuth()
  const { formatCurrency, currency } = useCurrency()
  const { colors: themeColors } = useTheme()
  const router = useRouter()
  const [ordersACobrar, setOrdersACobrar] = useState([])
  const [ordersCobrados, setOrdersCobrados] = useState([])
  const [searchCobrados, setSearchCobrados] = useState('')
  const [visibleCobrados, setVisibleCobrados] = useState(30)
  const [historyLoading, setHistoryLoading] = useState(true)
  const [historyError, setHistoryError] = useState(false)
  const historyRequest = useRef(0)
  const [ordersPendientes, setOrdersPendientes] = useState([])
  const [registeredCustomers, setRegisteredCustomers] = useState([])
  const [selectedOrder, setSelectedOrder] = useState(null)
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false)
  const [paymentOrderId, setPaymentOrderId] = useState(null)
  const [embeddedMode, setEmbeddedMode] = useState(false)

  const [paymentForm, setPaymentForm] = useState({
    customer_nombre: '',
    customer_telefono: '',
    acepta_promociones: false,
    metodo_pago: '',
    cupon_codigo: '',
    generar_factura: false,
    generar_recibo: false,
    factura_ruc: '',
    factura_nombre: '',
    factura_condicion: 'CONTADO',
    monto_recibido: '',
    // Campos para pago mixto
    monto_efectivo: '',
    monto_tarjeta: ''
  })

  const [appliedCoupon, setAppliedCoupon] = useState(null)
  const [couponLoading, setCouponLoading] = useState(false)
  const [tipInput, setTipInput] = useState('')
  const [processingPayment, setProcessingPayment] = useState(false)
  const amounts = checkoutAmounts(selectedOrder?.total ?? 0, appliedCoupon, tipInput, currency)
  const invalidTip = amounts.tip === null
  const supportsTip = selectedOrder !== null && Object.hasOwn(selectedOrder, 'propina')
  const change = roundAmount(Number(paymentForm.monto_recibido) - amounts.due, currency)
  const mixedPaid = Number(paymentForm.monto_efectivo) + Number(paymentForm.monto_tarjeta)
  const mixedDifference = roundAmount(mixedPaid - amounts.due, currency)

  const getOrderClientName = (order) => (
    order.customers?.nombre ||
    order.customer_nombre ||
    order.factura_nombre ||
    'Cliente sin nombre'
  )

  const isOrderMarkedPaid = (order) => Boolean(order?.metodo_pago && order?.fecha_pago)

  const filteredCobrados = ordersCobrados.filter((order) => {
    const query = searchCobrados.trim().toLocaleLowerCase()
    if (!query) return true
    const amount = collectedAmount(order)
    const numericQuery = query.replace(/[^\d]/g, '')
    const amountMatches = numericQuery && [String(order.total), String(amount), Math.round(amount).toLocaleString('es-PY')]
      .some((value) => value.replace(/[^\d]/g, '').includes(numericQuery))
    return [order.mesa, order.customers?.nombre, order.customer_nombre, order.factura_nombre]
      .some((value) => String(value || '').toLocaleLowerCase().includes(query)) || amountMatches
  })

  useEffect(() => {
    if (!authLoading && !user) {
      router.push('/login')
    }
  }, [user, authLoading, router])

  useEffect(() => {
    if (user && restaurant) {
      setOrdersCobrados([])
      setHistoryLoading(true)
      setHistoryError(false)
      loadOrders()
      loadRegisteredCustomers()
      const interval = setInterval(loadOrders, 30000)
      return () => {
        clearInterval(interval)
        historyRequest.current += 1
      }
    }
  }, [user, restaurant])

  // Abre el mismo diálogo de pago al llegar desde una tarjeta entregada.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const orderId = params.get('pedido')
    setEmbeddedMode(params.get('embed') === '1')
    if (orderId) setPaymentOrderId(orderId)
  }, [])

  useEffect(() => {
    if (!paymentOrderId || paymentDialogOpen) return

    const order = ordersACobrar.find((item) => item.id === paymentOrderId)
    if (!order) return

    const requested = new URLSearchParams(window.location.search).get('metodoVoz')
    if (requested !== null && (order.fecha_pago || order.metodo_pago)) {
      setPaymentOrderId(null)
      toast.error('Este pedido ya tiene un pago. Revisá la caja.')
      return
    }
    openPaymentDialog(order, (requested === 'TRANSFERENCIA' || Object.hasOwn(methods,requested)) ? requested : '')
    setPaymentOrderId(null)

    const url = new URL(window.location.href)
    url.searchParams.delete('pedido')
    url.searchParams.delete('metodoVoz')
    window.history.replaceState({}, '', `${url.pathname}${url.search}`)
  }, [paymentOrderId, paymentDialogOpen, ordersACobrar])

  const loadRegisteredCustomers = async () => {
    const { data, error } = await supabase
      .from('customers')
      .select('id, nombre, telefono, ruc')
      .eq('restaurant_id', restaurant.id)
      .order('nombre', { ascending: true })

    if (error) {
      console.error('Error cargando clientes para cobro:', error)
      return
    }

    setRegisteredCustomers(data || [])
  }

  const completeCustomerData = (customer) => {
    if (!customer) return

    setPaymentForm((current) => ({
      ...current,
      customer_nombre: customer.nombre || current.customer_nombre,
      customer_telefono: customer.telefono || current.customer_telefono,
      factura_nombre: customer.nombre || current.factura_nombre,
      factura_ruc: customer.ruc || current.factura_ruc
    }))
  }

  const handleCustomerNameChange = (name) => {
    setPaymentForm((current) => ({ ...current, customer_nombre: name }))

    const normalizedName = name.trim().toLocaleLowerCase()
    if (!normalizedName) return

    const customer = registeredCustomers.find(
      (item) => (item.nombre || '').trim().toLocaleLowerCase() === normalizedName
    )

    if (customer) completeCustomerData(customer)
  }

  const handleCustomerSelect = (customer) => {
    completeCustomerData(customer)
  }

  const handleInvoiceNameChange = (name) => {
    setPaymentForm((current) => ({ ...current, factura_nombre: name }))

    const normalizedName = name.trim().toLocaleLowerCase()
    if (!normalizedName) return

    const customer = registeredCustomers.find(
      (item) => (item.nombre || '').trim().toLocaleLowerCase() === normalizedName
    )

    if (customer) completeCustomerData(customer)
  }

  const handleInvoiceCustomerSelect = (customer) => {
    completeCustomerData(customer)
  }

  const loadOrders = async () => {
    const request = ++historyRequest.current
    const { data: aCobrar } = await supabase
      .from('orders')
      .select('*, order_items(*), customers(id, nombre, telefono, ruc)')
      .eq('restaurant_id', restaurant.id)
      .eq('estado', 'ENTREGADO')
      .order('created_at', { ascending: false })

    setOrdersACobrar(aCobrar || [])

    // Cargar pedidos PENDIENTES (marcados para cobrar después)
    const { data: pendientes } = await supabase
      .from('orders')
      .select('*, order_items(*), customers(id, nombre, telefono, ruc)')
      .eq('restaurant_id', restaurant.id)
      .eq('estado', 'PENDIENTE')
      .order('created_at', { ascending: false })

    setOrdersPendientes(pendientes || [])

    // Cargar el historial por fecha efectiva de cobro, en páginas para no
    // perder facturas cuando se supera el máximo de filas de Supabase.
    if (request !== historyRequest.current) return
    try {
      const cobrados = await fetchPaidHistory(supabase, restaurant.id)
      if (request !== historyRequest.current) return
      setOrdersCobrados(cobrados.map(order => readPaidOrder(order, formatCurrency)))
      setHistoryError(false)
    } catch (error) {
      if (request !== historyRequest.current) return
      console.error('Error cargando historial de cobrados:', error)
      setHistoryError(true)
    } finally {
      if (request === historyRequest.current) setHistoryLoading(false)
    }
  }

  const loadFacturaConfigForPdf = async (defaultConfig) => {
    let facturaConfig = defaultConfig

    try {
      const { data, error } = await supabase
        .from('factura_config')
        .select('config')
        .eq('restaurant_id', restaurant.id)
        .eq('tipo', 'factura')
        .single()

      if (!error && data?.config) {
        facturaConfig = data.config
        localStorage.setItem('facturaConfig', JSON.stringify(data.config))
        return facturaConfig
      }
    } catch (error) {
      console.error('Error cargando configuración de factura desde Supabase:', error)
    }

    try {
      const savedConfig = localStorage.getItem('facturaConfig')
      if (savedConfig) facturaConfig = JSON.parse(savedConfig)
    } catch (_) {
      // Se usa la configuración predeterminada si la guardada no es válida.
    }

    return facturaConfig
  }

  // El consumo neto ya excluye la propina. Usar el mismo total en las tres copias.
  const ajustarDescuento=(items,total)=>{
    const diferencia=Math.round(items.reduce((n,i)=>n+i.valorVenta,0)-Number(total))
    if(diferencia>0)items.push({codigo:'',cantidad:1,descripcion:'Descuento',precioUnitario:-diferencia,tipoIva:'IVA_10',valorVenta:-diferencia})
  }

  // Regenerar la factura de un pedido ya cobrado para volver a descargarla.
  const handleDownloadFacturaCobrada = async (order, antesDeCobrar=false) => {
    try {
      if (!order) return

      let items = order.order_items
      if (!items || items.length === 0) {
        const { data: fetched } = await supabase
          .from('order_items')
          .select('*')
          .eq('order_id', order.id)
        items = fetched || []
      }

      if (!items || items.length === 0) {
        toast.error('Este pedido no tiene productos asociados')
        return
      }

      const { generarFacturaPDF, calcularTotalesFactura, DEFAULT_CONFIG } = await import('@/lib/facturaGenerator')
      const facturaConfig = await loadFacturaConfigForPdf(DEFAULT_CONFIG)

      const itemsFactura = items.map((item, index) => ({
        codigo: String(index + 1).padStart(3, '0'),
        cantidad: item.cantidad,
        descripcion: item.nombre_item_snapshot || 'Producto',
        precioUnitario: Math.round(item.precio_unitario || 0),
        tipoIva: 'IVA_10',
        valorVenta: Math.round((item.precio_unitario || 0) * (item.cantidad || 0))
      }))

      ajustarDescuento(itemsFactura,order.total)
      const totales = calcularTotalesFactura(itemsFactura)
      const nombreCliente = order.factura_nombre || order.customers?.nombre || order.customer_nombre || 'CONSUMIDOR FINAL'
      const rucCliente = order.factura_ruc || order.customers?.ruc || order.customer_ruc || order.customers?.telefono || order.customer_telefono || 'X'
      const facturaData = {
        cliente: {
          nombre: nombreCliente,
          ruc: rucCliente,
          telefono: order.customers?.telefono || order.customer_telefono || ''
        },
        fecha: order.fecha_pago || order.created_at || new Date().toISOString(),
        condicionVenta: order.factura_condicion || 'CONTADO',
        items: itemsFactura,
        ...totales
      }

      const pdfBlob = generarFacturaPDF(facturaData, facturaConfig)
      const url = URL.createObjectURL(pdfBlob)
      const link = document.createElement('a')
      link.href = url
      const safeName = String(nombreCliente).toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 24)
      link.download = `factura_${safeName}_${order.id.slice(0, 8)}.pdf`
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      URL.revokeObjectURL(url)
      toast.success(antesDeCobrar?'PDF preparado. La cuenta sigue sin cobrar.':'Factura descargada')
    } catch (error) {
      console.error('Error generando factura:', error)
      toast.error('Error al generar la factura')
    }
  }

  // Función para exportar ventas del día a Excel
  const exportDailySalesToExcel = async () => {
    try {
      // Obtener fecha de hoy
      const today = new Date()
      today.setHours(0, 0, 0, 0)
      const tomorrow = new Date(today)
      tomorrow.setDate(tomorrow.getDate() + 1)

      // Filtrar pedidos del día
      const todaysOrders = ordersCobrados.filter(order => {
        const orderDate = new Date(order.fecha_pago)
        return orderDate >= today && orderDate < tomorrow
      })

      if (todaysOrders.length === 0) {
        toast.error('No hay ventas del día para exportar')
        return
      }

      // Calcular totales
      const totalVentas = todaysOrders.reduce((sum, o) => sum + parseFloat(o.total || 0), 0)
      const totalPropinas = todaysOrders.reduce((sum, order) => sum + Number(order.propina ?? 0), 0)
      const totalPedidos = todaysOrders.length

      // Crear contenido CSV (compatible con Excel)
      let csvContent = '\ufeff' // BOM para UTF-8
      csvContent += 'REPORTE DE VENTAS DEL DÍA\n'
      csvContent += `Fecha: ${today.toLocaleDateString('es-PY')}\n`
      csvContent += `Restaurante: ${restaurant?.nombre || 'N/A'}\n\n`
      csvContent += `Total Pedidos: ${totalPedidos}\n`
      csvContent += `Total Ventas: ${formatCurrency(totalVentas)}\n`
      csvContent += `Propinas: ${formatCurrency(totalPropinas)}\n`
      csvContent += `Total cobrado: ${formatCurrency(totalVentas + totalPropinas)}\n\n`
      csvContent += 'DETALLE DE VENTAS\n'
      csvContent += 'Pedido ID,Hora,Tipo,Mesa,Método Pago,Productos,Cantidad,Consumo,Propina,Total cobrado\n'

      todaysOrders.forEach(order => {
        const hora = new Date(order.fecha_pago).toLocaleTimeString('es-PY', { hour: '2-digit', minute: '2-digit' })
        const productos = order.order_items?.map(i => `${i.cantidad}x ${i.nombre_item_snapshot?.replace(/,/g, ' ')}`).join(' | ') || 'N/A'
        const cantidadItems = order.order_items?.reduce((sum, i) => sum + i.cantidad, 0) || 0

        csvContent += `${order.id.slice(0, 8)},${hora},${order.tipo},${order.mesa || 'N/A'},${order.metodo_pago},${productos},${cantidadItems},${order.total},${order.propina ?? 0},${collectedAmount(order)}\n`
      })

      csvContent += '\n\nDETALLE POR PRODUCTO\n'
      csvContent += 'Producto,Cantidad Vendida,Ingresos\n'

      // Agrupar por producto
      const productosTotales = {}
      todaysOrders.forEach(order => {
        order.order_items?.forEach(item => {
          const nombre = item.nombre_item_snapshot?.replace('🆕 ', '') || 'Producto'
          if (!productosTotales[nombre]) {
            productosTotales[nombre] = { cantidad: 0, total: 0 }
          }
          productosTotales[nombre].cantidad += item.cantidad
          productosTotales[nombre].total += (item.precio_unitario * item.cantidad)
        })
      })

      Object.entries(productosTotales)
        .sort((a, b) => b[1].total - a[1].total)
        .forEach(([nombre, data]) => {
          csvContent += `${nombre.replace(/,/g, ' ')},${data.cantidad},${data.total}\n`
        })

      // Descargar archivo
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `ventas_${today.toISOString().split('T')[0]}.csv`
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      URL.revokeObjectURL(url)

      toast.success('Reporte de ventas exportado exitosamente')
    } catch (error) {
      console.error('Error exportando ventas:', error)
      toast.error('Error al exportar ventas')
    }
  }

  // Función para marcar pedido como PENDIENTE (cobrar después)
  const handleMarcarPendiente = async (orderId) => {
    try {
      const { error } = await supabase
        .from('orders')
        .update({ estado: 'PENDIENTE' })
        .eq('id', orderId)

      if (error) throw error

      toast.success('Pedido movido a Pendientes')
      loadOrders()
    } catch (error) {
      console.error('Error marcando pendiente:', error)
      toast.error('Error al marcar como pendiente')
    }
  }

  // Función para regresar un pedido pendiente a "A Cobrar"
  const handleRegresarACobrar = async (orderId) => {
    try {
      const { error } = await supabase
        .from('orders')
        .update({ estado: 'ENTREGADO' })
        .eq('id', orderId)

      if (error) throw error

      toast.success('Pedido regresado a "A Cobrar"')
      loadOrders()
    } catch (error) {
      console.error('Error regresando pedido:', error)
      toast.error('Error al regresar el pedido')
    }
  }

  // Función para eliminar pedido
  const handleEliminarPedido = async (orderId) => {
    if (!confirm('¿Estás seguro de eliminar este pedido? Esta acción no se puede deshacer.')) {
      return
    }

    try {
      // Primero eliminar los items del pedido
      const { error: itemsError } = await supabase
        .from('order_items')
        .delete()
        .eq('order_id', orderId)

      if (itemsError) throw itemsError

      // Luego eliminar el pedido
      const { error: orderError } = await supabase
        .from('orders')
        .delete()
        .eq('id', orderId)

      if (orderError) throw orderError

      toast.success('Pedido eliminado correctamente')
      loadOrders()
    } catch (error) {
      console.error('Error eliminando pedido:', error)
      toast.error('Error al eliminar el pedido')
    }
  }

  const [tableRequest,setTableRequest] = useState(null)
  const [checkingRequest,setCheckingRequest] = useState(false)
  const [requestError,setRequestError] = useState('')
  useEffect(()=>{
    if(!paymentDialogOpen||!selectedOrder?.id||selectedOrder.estado!=='ENTREGADO')return
    const controller=new AbortController()
    salon('invoice',{local:restaurant.id, order:selectedOrder.id},controller.signal).then(data=>{
      if(controller.signal.aborted)return
      if(data){
        setTableRequest(data)
        setPaymentForm(f=>({...f,...checkoutDefaults(data),metodo_pago:selectedOrder.metodo_pago||data.metodo}))
      }
    }).catch(e=>{if(!controller.signal.aborted)setRequestError(e.message)})
      .finally(()=>{if(!controller.signal.aborted)setCheckingRequest(false)})
    return()=>controller.abort()
  },[paymentDialogOpen,selectedOrder?.id,restaurant?.id])

  const openPaymentDialog = (order, metodoVoz = '') => {
    setTableRequest(null)
    setRequestError('')
    setCheckingRequest(order.estado==='ENTREGADO')
    setSelectedOrder(order)
    setTipInput('')
    setPaymentForm({
      customer_nombre: order.customers?.nombre || order.customer_nombre || '',
      customer_telefono: order.customers?.telefono || order.customer_telefono || '',
      acepta_promociones: false,
      metodo_pago: order.metodo_pago || metodoVoz,
      cupon_codigo: '',
      generar_factura: Boolean(order.metodo_pago && (order.customers?.ruc || order.factura_ruc) && (order.customers?.nombre || order.factura_nombre || order.customer_nombre)),
      generar_recibo: false,
      factura_ruc: order.customers?.ruc || order.factura_ruc || '',
      factura_nombre: order.customers?.nombre || order.factura_nombre || order.customer_nombre || '',
      factura_condicion: 'CONTADO',
      monto_recibido: '',
      monto_efectivo: '',
      monto_tarjeta: ''
    })
    setAppliedCoupon(null)
    setPaymentDialogOpen(true)
  }

  const validateAndApplyCoupon = async () => {
    if (!paymentForm.cupon_codigo) {
      toast.error('Ingresa un código de cupón')
      return
    }

    setCouponLoading(true)
    try {
      const { data: coupon, error } = await supabase
        .from('coupons')
        .select('*')
        .eq('restaurant_id', restaurant.id)
        .eq('codigo', paymentForm.cupon_codigo.toUpperCase())
        .eq('activo', true)
        .single()

      if (error || !coupon) {
        toast.error('Cupón no válido o no existe')
        setCouponLoading(false)
        return
      }

      if (coupon.fecha_vencimiento) {
        const today = new Date()
        const vencimiento = new Date(coupon.fecha_vencimiento)
        if (today > vencimiento) {
          toast.error('Cupón vencido')
          setCouponLoading(false)
          return
        }
      }

      if (coupon.limite_usos && coupon.veces_usado >= coupon.limite_usos) {
        toast.error('Cupón alcanzó el límite de usos')
        setCouponLoading(false)
        return
      }

      if (coupon.monto_minimo && selectedOrder.total < coupon.monto_minimo) {
        toast.error(`El pedido debe ser mínimo de ${formatCurrency(coupon.monto_minimo)}`)
        setCouponLoading(false)
        return
      }

      setAppliedCoupon(coupon)
      toast.success('¡Cupón aplicado!')
    } catch (error) {
      console.error('Error validando cupón:', error)
      toast.error('Error al validar cupón')
    }
    setCouponLoading(false)
  }

  const buscarClientePorRUC = async (ruc) => {
    if (!ruc || ruc.length < 3) return

    try {
      let { data: cliente, error } = await supabase
        .from('customers')
        .select('*')
        .eq('restaurant_id', restaurant.id)
        .eq('ruc', ruc)
        .limit(1)
        .single()

      if (error || !cliente) {
        const { data: clienteTel } = await supabase
          .from('customers')
          .select('*')
          .eq('restaurant_id', restaurant.id)
          .eq('telefono', ruc)
          .limit(1)
          .single()

        cliente = clienteTel
      }

      if (cliente) {
        setPaymentForm({
          ...paymentForm,
          factura_ruc: ruc,
          factura_nombre: cliente.nombre || '',
          customer_nombre: cliente.nombre || '',
          customer_telefono: cliente.telefono || ''
        })
        toast.success('Cliente encontrado')
      } else {
        setPaymentForm({
          ...paymentForm,
          factura_ruc: ruc,
          factura_nombre: ''
        })
        toast.info('Cliente no encontrado. Complete los datos para registrarlo.')
      }
    } catch (error) {
      console.error('Error buscando cliente:', error)
    }
  }

  // Generar Recibo PDF
  const generarReciboPDF = async (orderItems, { total, tip, due }) => {
    try {
      const { jsPDF } = await import('jspdf')

      // Cargar configuración del recibo
      let config = {
        pageWidth: 80,
        pageHeight: 200,
        marginLeft: 5,
        marginTop: 5,
        fontSize: 8,
        lineHeight: 4
      }

      try {
        const savedConfig = localStorage.getItem('reciboConfig')
        if (savedConfig) {
          config = { ...config, ...JSON.parse(savedConfig) }
        }
      } catch (e) {
        console.log('Usando configuración de recibo por defecto')
      }

      const doc = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: [config.pageWidth, config.pageHeight]
      })

      doc.setFont('helvetica', 'normal')
      doc.setFontSize(config.fontSize)

      let y = config.marginTop

      // Nombre del restaurante
      doc.setFontSize(12)
      doc.setFont('helvetica', 'bold')
      doc.text(restaurant?.nombre || 'Restaurante', config.pageWidth / 2, y, { align: 'center' })
      y += 5

      // Dirección y teléfono
      doc.setFontSize(8)
      doc.setFont('helvetica', 'normal')
      if (restaurant?.direccion) {
        doc.text(restaurant.direccion, config.pageWidth / 2, y, { align: 'center' })
        y += 4
      }
      if (restaurant?.telefono) {
        doc.text(`Tel: ${restaurant.telefono}`, config.pageWidth / 2, y, { align: 'center' })
        y += 4
      }

      // Línea separadora
      y += 2
      doc.line(config.marginLeft, y, config.pageWidth - config.marginLeft, y)
      y += 4

      // Fecha y hora
      const fecha = new Date()
      doc.text(`Fecha: ${fecha.toLocaleDateString('es-PY')}`, config.marginLeft, y)
      y += 4
      doc.text(`Hora: ${fecha.toLocaleTimeString('es-PY')}`, config.marginLeft, y)
      y += 4

      // Cliente
      doc.text('Cliente: Sin Nombre', config.marginLeft, y)
      y += 6

      // Línea separadora
      doc.line(config.marginLeft, y, config.pageWidth - config.marginLeft, y)
      y += 4

      // Encabezado de productos
      doc.setFont('helvetica', 'bold')
      doc.text('Cant.', config.marginLeft, y)
      doc.text('Descripción', config.marginLeft + 10, y)
      doc.text('Total', config.pageWidth - config.marginLeft, y, { align: 'right' })
      y += 4
      doc.setFont('helvetica', 'normal')

      // Productos
      orderItems.forEach(item => {
        const descripcion = item.nombre_item_snapshot.substring(0, 20)
        const subtotal = item.cantidad * item.precio_unitario

        doc.text(item.cantidad.toString(), config.marginLeft, y)
        doc.text(descripcion, config.marginLeft + 10, y)
        doc.text(formatearNumeroRecibo(subtotal), config.pageWidth - config.marginLeft, y, { align: 'right' })
        y += 4
      })

      // Línea separadora
      y += 2
      doc.line(config.marginLeft, y, config.pageWidth - config.marginLeft, y)
      y += 4

      if (tip > 0) {
        doc.text('Consumo', config.marginLeft, y)
        doc.text(formatearNumeroRecibo(total), config.pageWidth - config.marginLeft, y, { align: 'right' })
        y += 4
        doc.text('Propina', config.marginLeft, y)
        doc.text(formatearNumeroRecibo(tip), config.pageWidth - config.marginLeft, y, { align: 'right' })
        y += 5
      }

      // Total
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(10)
      doc.text('TOTAL:', config.marginLeft, y)
      doc.text(formatearNumeroRecibo(due), config.pageWidth - config.marginLeft, y, { align: 'right' })
      y += 6

      // Mensaje de agradecimiento
      doc.setFontSize(8)
      doc.setFont('helvetica', 'normal')
      doc.text('¡Gracias por su compra!', config.pageWidth / 2, y, { align: 'center' })

      return doc.output('blob')
    } catch (error) {
      console.error('Error generando recibo:', error)
      throw error
    }
  }

  const imprimirPdfBlob = (pdfBlob) => new Promise((resolve, reject) => {
    const url = URL.createObjectURL(pdfBlob)
    const iframe = document.createElement('iframe')
    iframe.style.position = 'fixed'
    iframe.style.right = '0'
    iframe.style.bottom = '0'
    iframe.style.width = '0'
    iframe.style.height = '0'
    iframe.style.border = '0'

    const cleanup = () => {
      setTimeout(() => {
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe)
        }
        URL.revokeObjectURL(url)
      }, 1000)
    }

    iframe.onload = () => {
      setTimeout(() => {
        try {
          iframe.contentWindow?.focus()
          iframe.contentWindow?.print()
          cleanup()
          resolve()
        } catch (error) {
          cleanup()
          reject(error)
        }
      }, 300)
    }

    iframe.onerror = () => {
      cleanup()
      reject(new Error('No se pudo cargar el recibo para imprimir'))
    }

    iframe.src = url
    document.body.appendChild(iframe)
  })

  const formatearNumeroRecibo = (numero) => {
    if (currency !== 'PYG') return formatCurrency(numero)
    return new Intl.NumberFormat('es-PY', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0
    }).format(Math.round(numero))
  }

  // Función para convertir unidades de medida
  const convertirUnidades = (cantidad, unidadOrigen, unidadDestino) => {
    // Si son iguales, no hay conversión
    if (unidadOrigen === unidadDestino) {
      return cantidad
    }

    // Conversiones de peso
    if (unidadOrigen === 'gramo' && unidadDestino === 'kg') {
      return cantidad / 1000 // 1000g = 1kg
    }
    if (unidadOrigen === 'kg' && unidadDestino === 'gramo') {
      return cantidad * 1000
    }

    // Conversiones de volumen
    if (unidadOrigen === 'ml' && unidadDestino === 'litro') {
      return cantidad / 1000 // 1000ml = 1L
    }
    if (unidadOrigen === 'litro' && unidadDestino === 'ml') {
      return cantidad * 1000
    }

    // Si no hay conversión conocida, devolver la cantidad original
    console.log(`⚠️ No hay conversión de ${unidadOrigen} a ${unidadDestino}, usando cantidad original`)
    return cantidad
  }

  // Función para procesar descuento de stock al cobrar
  const procesarDescuentoStock = async (orderId) => {
    const alertas = []
    let productosDescontados = []

    try {
      console.log('🔄 Iniciando descuento de stock para pedido:', orderId)

      // Obtener items del pedido con información del menu_item
      const { data: orderItems, error: itemsError } = await supabase
        .from('order_items')
        .select('*, menu_items(id, nombre, usar_stock_avanzado, crear_en_stock)')
        .eq('order_id', orderId)

      if (itemsError) {
        console.error('❌ Error obteniendo items del pedido:', itemsError)
        toast.error('Error al obtener items del pedido para stock')
        return alertas
      }

      if (!orderItems || orderItems.length === 0) {
        console.log('⚠️ No hay items en el pedido')
        return alertas
      }

      console.log(`📦 Items encontrados: ${orderItems.length}`)

      // Procesar cada item del pedido
      for (const item of orderItems) {
        const menuItem = item.menu_items

        if (!menuItem) {
          console.log(`⚠️ Item ${item.nombre_item_snapshot} no tiene menu_item asociado (menu_item_id: ${item.menu_item_id})`)
          continue
        }

        console.log(`📍 Procesando: ${item.cantidad}x ${menuItem.nombre} (stock_avanzado: ${menuItem.usar_stock_avanzado}, crear_en_stock: ${menuItem.crear_en_stock})`)

        // Caso 1: Producto usa stock avanzado (tiene receta)
        if (menuItem.usar_stock_avanzado) {
          // Obtener la receta del producto con unidad_medida
          const { data: recetas, error: recetaError } = await supabase
            .from('menu_receta')
            .select('*, stock_items(id, nombre, cantidad, stock_minimo_alerta, unidad_medida)')
            .eq('menu_item_id', menuItem.id)

          if (recetaError) {
            console.error(`❌ Error obteniendo receta para ${menuItem.nombre}:`, recetaError)
            continue
          }

          if (!recetas || recetas.length === 0) {
            console.log(`⚠️ Producto ${menuItem.nombre} tiene stock avanzado pero no tiene receta configurada`)
            continue
          }

          console.log(`🍳 Recetas encontradas: ${recetas.length}`)

          // Descontar cada insumo de la receta
          for (const receta of recetas) {
            const stockItem = receta.stock_items
            if (!stockItem) {
              console.log('⚠️ Receta sin stock_item asociado')
              continue
            }

            // Obtener unidades
            const unidadStock = stockItem.unidad_medida || 'unidad'

            // Calcular cantidad a descontar con conversión de unidades
            // La receta siempre se guarda en la unidad más pequeña (gramos, ml, unidades)
            let cantidadBase = receta.cantidad_usada * item.cantidad
            let cantidadADescontar = cantidadBase

            // Conversión automática: si stock está en kg/litro, la receta está en g/ml
            if (unidadStock === 'kg') {
              cantidadADescontar = cantidadBase / 1000 // gramos a kg
              console.log(`   → Conversión: ${cantidadBase}g = ${cantidadADescontar}kg`)
            } else if (unidadStock === 'litro') {
              cantidadADescontar = cantidadBase / 1000 // ml a litros
              console.log(`   → Conversión: ${cantidadBase}ml = ${cantidadADescontar}L`)
            }

            const nuevaCantidad = stockItem.cantidad - cantidadADescontar

            console.log(`   → ${stockItem.nombre}: ${stockItem.cantidad} - ${cantidadADescontar} = ${nuevaCantidad} ${unidadStock}`)

            // Actualizar stock
            const { error: updateError } = await supabase
              .from('stock_items')
              .update({
                cantidad: nuevaCantidad
              })
              .eq('id', stockItem.id)

            if (updateError) {
              console.error(`❌ Error actualizando stock de ${stockItem.nombre}:`, updateError)
              toast.error(`Error al descontar ${stockItem.nombre}`)
              continue
            }

            // Registrar movimiento
            const { error: movError } = await supabase
              .from('stock_movimientos')
              .insert({
                stock_item_id: stockItem.id,
                tipo: 'egreso',
                cantidad: cantidadADescontar,
                motivo: `Venta - Pedido cobrado (${menuItem.nombre})`,
                order_id: orderId
              })

            if (movError) {
              console.log('⚠️ Error registrando movimiento:', movError)
            }

            productosDescontados.push(`${stockItem.nombre}: -${cantidadADescontar}`)

            // Verificar si quedó por debajo del mínimo
            if (nuevaCantidad <= stockItem.stock_minimo_alerta) {
              alertas.push({
                tipo: 'stock_bajo',
                producto: stockItem.nombre,
                cantidad_actual: nuevaCantidad
              })
            }

            console.log(`✅ Descontado ${cantidadADescontar} de ${stockItem.nombre}`)
          }
        }

        // Caso 2: Producto creado directamente en stock (vendible entero)
        else if (menuItem.crear_en_stock) {
          console.log(`📦 Buscando producto vendible: ${menuItem.nombre}`)

          // Buscar el producto en stock_items por nombre
          const { data: stockItems, error: stockError } = await supabase
            .from('stock_items')
            .select('*')
            .eq('restaurant_id', restaurant.id)
            .eq('nombre', menuItem.nombre)
            .limit(1)

          if (stockError) {
            console.error(`❌ Error buscando stock para ${menuItem.nombre}:`, stockError)
            continue
          }

          if (!stockItems || stockItems.length === 0) {
            console.log(`⚠️ Producto ${menuItem.nombre} no encontrado en stock_items`)
            continue
          }

          const stockItem = stockItems[0]
          const nuevaCantidad = stockItem.cantidad - item.cantidad

          console.log(`   → Descontando ${item.cantidad} de ${stockItem.nombre} (actual: ${stockItem.cantidad}, nuevo: ${nuevaCantidad})`)

          // Actualizar stock
          const { error: updateError } = await supabase
            .from('stock_items')
            .update({
              cantidad: nuevaCantidad
            })
            .eq('id', stockItem.id)

          if (updateError) {
            console.error(`❌ Error actualizando stock de ${stockItem.nombre}:`, updateError)
            toast.error(`Error al descontar ${stockItem.nombre}`)
            continue
          }

          // Registrar movimiento
          const { error: movError } = await supabase
            .from('stock_movimientos')
            .insert({
              stock_item_id: stockItem.id,
              tipo: 'egreso',
              cantidad: item.cantidad,
              motivo: 'Venta - Pedido cobrado',
              order_id: orderId
            })

          if (movError) {
            console.log('⚠️ Error registrando movimiento:', movError)
          }

          productosDescontados.push(`${stockItem.nombre}: -${item.cantidad}`)

          // Verificar si quedó por debajo del mínimo
          if (nuevaCantidad <= stockItem.stock_minimo_alerta) {
            alertas.push({
              tipo: 'stock_bajo',
              producto: stockItem.nombre,
              cantidad_actual: nuevaCantidad
            })
          }

          console.log(`✅ Descontado ${item.cantidad} de ${stockItem.nombre}`)
        } else {
          console.log(`ℹ️ Producto ${menuItem.nombre} no usa stock avanzado ni está en stock`)
        }
      }

      // Mostrar resumen de lo descontado
      if (productosDescontados.length > 0) {
        console.log(`✅ Stock actualizado: ${productosDescontados.join(', ')}`)
        toast.success(`Stock actualizado: ${productosDescontados.join(', ')}`)
      } else {
        console.log('ℹ️ No se descontó ningún producto del stock')
      }

    } catch (error) {
      console.error('❌ Error general procesando stock:', error)
      toast.error('Error procesando descuento de stock')
    }

    return alertas
  }

  const handleProcessPayment = async () => {
    if (processingPayment || invalidTip || checkingRequest) return
    if (paymentForm.generar_factura && (!paymentForm.factura_ruc?.trim() || !paymentForm.factura_nombre?.trim())) {
      toast.error('Completá el RUC o C.I. y el nombre de la factura.')
      return
    }
    if (!paymentForm.metodo_pago) {
      toast.error('Selecciona un método de pago')
      return
    }

    if (paymentForm.metodo_pago === 'EFECTIVO' && paymentForm.monto_recibido && change < 0) {
      toast.error('El monto recibido es menor al total')
      return
    }

    if (paymentForm.metodo_pago === 'MIXTO') {
      const parts = [paymentForm.monto_efectivo, paymentForm.monto_tarjeta].map(Number)
      if (parts.some(part => !Number.isFinite(part) || part < 0 || part !== roundAmount(part, currency))) {
        toast.error('Revisá los importes del pago mixto')
        return
      }
    }
    if (paymentForm.metodo_pago === 'MIXTO' && mixedDifference < 0) {
      toast.error(`Falta ${formatCurrency(-mixedDifference)} para completar el pago`)
      return
    }

    const payment = paymentFields(paymentForm, amounts.tip, supportsTip, formatCurrency)
    if (payment.metodo_pago.length > 50 || (amounts.tip > 0 && readPaidOrder(payment, formatCurrency).propina !== amounts.tip)) {
      toast.error('No se pudo registrar el detalle del pago. Revisá el método y los importes.')
      return
    }
    setProcessingPayment(true)
    try {
      let customerId = selectedOrder.customer_id

      if (paymentForm.generar_factura && paymentForm.factura_nombre && paymentForm.factura_ruc) {
        let { data: existingCustomer } = await supabase
          .from('customers')
          .select('*')
          .eq('restaurant_id', restaurant.id)
          .eq('ruc', paymentForm.factura_ruc)
          .single()

        if (!existingCustomer) {
          const { data: customerByTel } = await supabase
            .from('customers')
            .select('*')
            .eq('restaurant_id', restaurant.id)
            .eq('telefono', paymentForm.factura_ruc)
            .single()

          existingCustomer = customerByTel
        }

        if (existingCustomer) {
          const updateData = {
            nombre: paymentForm.factura_nombre,
            acepta_marketing_whatsapp: paymentForm.acepta_promociones
          }

          try {
            await supabase
              .from('customers')
              .update({ ...updateData, ruc: paymentForm.factura_ruc })
              .eq('id', existingCustomer.id)
          } catch (e) {
            await supabase
              .from('customers')
              .update(updateData)
              .eq('id', existingCustomer.id)
          }

          customerId = existingCustomer.id
        } else {
          const newCustomerData = {
            restaurant_id: restaurant.id,
            nombre: paymentForm.factura_nombre,
            telefono: paymentForm.factura_ruc,
            acepta_marketing_whatsapp: paymentForm.acepta_promociones
          }

          try {
            newCustomerData.ruc = paymentForm.factura_ruc
          } catch (e) {
            console.log('Campo RUC no disponible')
          }

          const { data: newCustomer } = await supabase
            .from('customers')
            .insert([newCustomerData])
            .select()
            .single()

          customerId = newCustomer?.id
        }
      } else if (paymentForm.customer_nombre && paymentForm.customer_telefono) {
        const { data: existingCustomer } = await supabase
          .from('customers')
          .select('*')
          .eq('restaurant_id', restaurant.id)
          .eq('telefono', paymentForm.customer_telefono)
          .single()

        if (existingCustomer) {
          await supabase
            .from('customers')
            .update({
              nombre: paymentForm.customer_nombre,
              acepta_marketing_whatsapp: paymentForm.acepta_promociones
            })
            .eq('id', existingCustomer.id)
          customerId = existingCustomer.id
        } else {
          const { data: newCustomer } = await supabase
            .from('customers')
            .insert([{
              restaurant_id: restaurant.id,
              nombre: paymentForm.customer_nombre,
              telefono: paymentForm.customer_telefono,
              acepta_marketing_whatsapp: paymentForm.acepta_promociones
            }])
            .select()
            .single()
          customerId = newCustomer?.id
        }
      }

      const { error: orderError } = await supabase
        .from('orders')
        .update({
          customer_id: customerId,
          customer_nombre: paymentForm.customer_nombre || null,
          estado: 'PAGADO',
          ...payment,
          fecha_pago: new Date().toISOString(),
          total: amounts.total
        })
        .eq('id', selectedOrder.id)
        .eq('restaurant_id', restaurant.id)
        .eq('estado', selectedOrder.estado)
        .select('id')
        .single()

      if (orderError) throw orderError

      if (appliedCoupon) {
        await supabase
          .from('coupons')
          .update({ veces_usado: appliedCoupon.veces_usado + 1 })
          .eq('id', appliedCoupon.id)
      }

      // Procesar descuento de stock
      try {
        const alertasStock = await procesarDescuentoStock(selectedOrder.id)
        if (alertasStock.length > 0) {
          const alertasTexto = alertasStock.map(a => `${a.producto}: ${a.cantidad_actual}`).join(', ')
          toast.warning(`Stock bajo detectado: ${alertasTexto}`)
        }
      } catch (stockErr) {
        console.error('Error en descuento de stock:', stockErr)
        toast.warning('El pago se procesó pero hubo un error al actualizar el stock')
      }

      // Obtener items para factura/recibo
      const { data: orderItems } = await supabase
        .from('order_items')
        .select('*')
        .eq('order_id', selectedOrder.id)

      // Generar factura si está marcada
      if (paymentForm.generar_factura && orderItems && orderItems.length > 0) {
        try {
          const { generarFacturaPDF, calcularTotalesFactura, DEFAULT_CONFIG } = await import('@/lib/facturaGenerator')

          const facturaConfig = await loadFacturaConfigForPdf(DEFAULT_CONFIG)

          const itemsFactura = orderItems.map((item, index) => ({
            codigo: String(index + 1).padStart(3, '0'),
            cantidad: item.cantidad,
            descripcion: item.nombre_item_snapshot,
            precioUnitario: Math.round(item.precio_unitario),
            tipoIva: 'IVA_10',
            valorVenta: Math.round(item.precio_unitario * item.cantidad)
          }))

          ajustarDescuento(itemsFactura,amounts.total)
          const totales = calcularTotalesFactura(itemsFactura)

          const facturaData = {
            cliente: {
              nombre: paymentForm.factura_nombre || paymentForm.customer_nombre,
              ruc: paymentForm.factura_ruc,
              telefono: paymentForm.customer_telefono
            },
            fecha: new Date().toISOString(),
            condicionVenta: paymentForm.factura_condicion,
            items: itemsFactura,
            ...totales
          }

          const pdfBlob = generarFacturaPDF(facturaData, facturaConfig)
          const url = URL.createObjectURL(pdfBlob)
          const link = document.createElement('a')
          link.href = url
          link.download = `factura_${selectedOrder.id.slice(0, 8)}_${Date.now()}.pdf`
          document.body.appendChild(link)
          link.click()
          document.body.removeChild(link)
          URL.revokeObjectURL(url)
        } catch (facturaError) {
          console.error('Error generando factura:', facturaError)
          toast.warning('Error al generar factura')
        }
      }

      // Generar recibo si está marcado
      if (paymentForm.generar_recibo && orderItems && orderItems.length > 0) {
        try {
          const pdfBlob = await generarReciboPDF(orderItems, amounts)
          await imprimirPdfBlob(pdfBlob)
          toast.success('Recibo enviado a impresión')
        } catch (reciboError) {
          console.error('Error generando recibo:', reciboError)
          toast.warning('Error al generar recibo')
        }
      }

      const vuelto = paymentForm.metodo_pago === 'MIXTO' ? mixedDifference
        : paymentForm.metodo_pago === 'EFECTIVO' ? change : 0
      if (vuelto > 0) {
        toast.success(`¡Pago procesado! Vuelto: ${formatCurrency(vuelto)}`, { duration: 5000 })
      } else {
        toast.success('¡Pago procesado exitosamente!')
      }

      setPaymentDialogOpen(false)
      loadOrders()
      if (window.parent !== window) {
        window.parent.postMessage({ type: 'crm-restaurante:payment-complete' }, window.location.origin)
      }
    } catch (error) {
      console.error('Error procesando pago:', error)
      toast.error('Error al procesar pago')
    } finally {
      setProcessingPayment(false)
    }
  }

  if (authLoading || !user) {
    return <div className="flex items-center justify-center min-h-screen">Cargando...</div>
  }

  return (
    <div className={embeddedMode ? 'min-h-screen bg-transparent' : 'flex min-h-screen bg-gray-50'}>
      {!embeddedMode && <Sidebar />}
      {embeddedMode && !paymentDialogOpen && <p className="p-5 text-center">{historyLoading ? 'Consultando caja…' : 'Sin cobro abierto. Revisá si el pedido sigue disponible.'}</p>}
      <div className={embeddedMode ? 'hidden' : 'flex-1 overflow-auto'}>
      <div className="container mx-auto px-4 py-6">
        <div className="mb-6">
          <h1 className="text-3xl font-bold text-gray-800">Sistema de Cobro</h1>
          <p className="text-gray-600">Gestiona los pagos de pedidos</p>
        </div>

        {restaurant?.id && !embeddedMode && <ReporteVoz local={restaurant.id} refresh={loadOrders}/>}
        <Tabs defaultValue="acobrar" className="space-y-4">
          <TabsList>
            <TabsTrigger value="acobrar">A Cobrar ({ordersACobrar.length})</TabsTrigger>
            <TabsTrigger value="pendientes" className="data-[state=active]:bg-amber-500 data-[state=active]:text-white">
              <Clock className="mr-1 h-4 w-4" /> Pendientes ({ordersPendientes.length})
            </TabsTrigger>
            <TabsTrigger value="cobrados">Cobrados ({ordersCobrados.length})</TabsTrigger>
            <TabsTrigger value="rapido" className="bg-green-100 text-green-700 data-[state=active]:bg-green-500 data-[state=active]:text-white">
              ⚡ Cobro Rápido
            </TabsTrigger>
          </TabsList>

          <TabsContent value="acobrar">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {ordersACobrar.map(order => {
                // Identificar items nuevos (tienen 🆕 o es_adicional)
                const itemsOriginales = order.order_items?.filter(i => !i.nombre_item_snapshot?.startsWith('🆕') && !i.es_adicional) || []
                const itemsNuevos = order.order_items?.filter(i => i.nombre_item_snapshot?.startsWith('🆕') || i.es_adicional) || []

                return (
                <Card key={order.id} className={`border-2 ${itemsNuevos.length > 0 ? 'border-green-400 shadow-lg' : 'border-orange-200'}`}>
                  <CardHeader className={itemsNuevos.length > 0 ? 'bg-green-50' : 'bg-orange-50'}>
                    <div className="flex items-start justify-between">
                      <div>
                        <CardTitle className="text-lg flex flex-wrap items-center gap-y-1">
                          {getOrderClientName(order)}
                          {isOrderMarkedPaid(order) && (
                            <Badge className="ml-2 bg-green-600 text-xs">✓ {paidOrderLabel(order.metodo_pago)}</Badge>
                          )}
                          {itemsNuevos.length > 0 && (
                            <span className="ml-2 bg-green-500 text-white text-xs px-2 py-0.5 rounded-full animate-pulse">
                              +{itemsNuevos.length} NUEVO
                            </span>
                          )}
                        </CardTitle>
                        <p className="text-sm text-gray-600 mt-1">
                          {new Date(order.created_at).toLocaleString('es-ES')}
                        </p>
                      </div>
                      <Badge className="bg-orange-500">ENTREGADO</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="pt-4 space-y-3">
                    <div className="space-y-2 text-sm">
                      <div className="flex justify-between">
                        <span className="text-gray-600">Tipo:</span>
                        <span className="font-medium">{order.tipo}</span>
                      </div>
                      {order.mesa && (
                        <div className="flex justify-between">
                          <span className="text-gray-600">Mesa:</span>
                          <span className="font-medium">{order.mesa}</span>
                        </div>
                      )}
                      {order.customers && (
                        <div className="flex justify-between">
                          <span className="text-gray-600">Cliente:</span>
                          <span className="font-medium">{order.customers.nombre}</span>
                        </div>
                      )}
                    </div>

                    {/* Nota de cocina si hay items nuevos */}
                    {order.nota_cocina && (
                      <div className="bg-yellow-100 p-2 rounded text-xs border border-yellow-300">
                        <span className="font-bold text-yellow-800">⚠️ Nota:</span>
                        <span className="text-yellow-900 ml-1">{order.nota_cocina}</span>
                      </div>
                    )}

                    <div className="border-t pt-2">
                      <p className="font-semibold mb-1 text-sm">Productos:</p>

                      {/* Items originales */}
                      {itemsOriginales.map(item => (
                        <div key={item.id} className={`flex justify-between gap-2 text-xs mb-1 ${isTakeawayItemName(item.nombre_item_snapshot) ? 'bg-amber-100 px-2 py-1 rounded border-l-4 border-amber-500 text-amber-800 font-bold' : ''}`}>
                          <span>
                            {item.cantidad}x {getDisplayItemName(item.nombre_item_snapshot)}
                            {isTakeawayItemName(item.nombre_item_snapshot) && <Badge className="ml-2 bg-amber-500 text-[10px]">PARA LLEVAR</Badge>}
                          </span>
                          <span className="font-medium">{formatCurrency(item.precio_unitario * item.cantidad)}</span>
                        </div>
                      ))}

                      {/* Items nuevos separados */}
                      {itemsNuevos.length > 0 && (
                        <div className="mt-2 pt-2 border-t border-green-300 bg-green-50 rounded p-2">
                          <p className="text-xs font-bold text-green-700 mb-1">🆕 NUEVOS ITEMS:</p>
                          {itemsNuevos.map(item => (
                            <div key={item.id} className={`flex justify-between gap-2 text-xs mb-1 font-medium ${isTakeawayItemName(item.nombre_item_snapshot) ? 'bg-amber-100 px-2 py-1 rounded border-l-4 border-amber-500 text-amber-800' : 'text-green-800'}`}>
                              <span>
                                {item.cantidad}x {getDisplayItemName(item.nombre_item_snapshot)}
                                {isTakeawayItemName(item.nombre_item_snapshot) && <Badge className="ml-2 bg-amber-500 text-[10px]">PARA LLEVAR</Badge>}
                              </span>
                              <span>{formatCurrency(item.precio_unitario * item.cantidad)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="border-t pt-3 flex justify-between items-center">
                      <span className="text-lg font-bold">TOTAL:</span>
                      <span className="text-2xl font-bold" style={{ color: themeColors.secondary }}>{formatCurrency(order.total)}</span>
                    </div>

                    <div className="flex space-x-2">
                      <Button
                        className="flex-1 hover:opacity-90 text-lg py-6"
                        style={{ backgroundColor: themeColors.secondary }}
                        onClick={() => openPaymentDialog(order)}
                      >
                        <CreditCard className="mr-2 h-5 w-5" /> Cobrar
                      </Button>
                      <Button
                        variant="outline"
                        className="py-6 border-amber-400 text-amber-700 hover:bg-amber-50"
                        onClick={() => handleMarcarPendiente(order.id)}
                        title="Marcar como Pendiente"
                      >
                        <Clock className="h-5 w-5" />
                      </Button>
                      <Button
                        variant="destructive"
                        className="py-6"
                        onClick={() => handleEliminarPedido(order.id)}
                      >
                        <Trash2 className="h-5 w-5" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              )})}
            </div>

            {ordersACobrar.length === 0 && (
              <Card>
                <CardContent className="py-12 text-center">
                  <DollarSign className="h-12 w-12 text-gray-400 mx-auto mb-3" />
                  <p className="text-gray-600">No hay pedidos pendientes de cobro</p>
                </CardContent>
              </Card>
            )}
          </TabsContent>

          {/* Pestaña PENDIENTES - Pedidos guardados para cobrar después */}
          <TabsContent value="pendientes">
            <div className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded-lg flex items-center">
              <Clock className="h-5 w-5 text-amber-600 mr-2" />
              <p className="text-sm text-amber-800">
                Pedidos marcados para cobrar más tarde. Podés cobrarlos cuando quieras.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {ordersPendientes.map(order => (
                <Card key={order.id} className="border-2 border-amber-300 shadow-md">
                  <CardHeader className="bg-amber-50">
                    <div className="flex items-start justify-between">
                      <div>
                        <CardTitle className="text-lg flex flex-wrap items-center gap-y-1">
                          {getOrderClientName(order)}
                          {isOrderMarkedPaid(order) && (
                            <Badge className="ml-2 bg-green-600 text-xs">✓ {paidOrderLabel(order.metodo_pago)}</Badge>
                          )}
                        </CardTitle>
                        <p className="text-sm text-gray-600 mt-1">
                          {new Date(order.created_at).toLocaleString('es-ES')}
                        </p>
                      </div>
                      <Badge className="bg-amber-500">PENDIENTE</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="pt-4 space-y-3">
                    <div className="space-y-2 text-sm">
                      <div className="flex justify-between">
                        <span className="text-gray-600">Tipo:</span>
                        <span className="font-medium">{order.tipo}</span>
                      </div>
                      {order.mesa && (
                        <div className="flex justify-between">
                          <span className="text-gray-600">Mesa:</span>
                          <span className="font-medium">{order.mesa}</span>
                        </div>
                      )}
                      {order.customers && (
                        <div className="flex justify-between">
                          <span className="text-gray-600">Cliente:</span>
                          <span className="font-medium">{order.customers.nombre}</span>
                        </div>
                      )}
                    </div>

                    <div className="border-t pt-2">
                      <p className="font-semibold mb-1 text-sm">Productos:</p>
                      {order.order_items?.map(item => (
                        <div key={item.id} className={`flex justify-between gap-2 text-xs mb-1 ${isTakeawayItemName(item.nombre_item_snapshot) ? 'bg-amber-100 px-2 py-1 rounded border-l-4 border-amber-500 text-amber-800 font-bold' : ''}`}>
                          <span>
                            {item.cantidad}x {getDisplayItemName(item.nombre_item_snapshot)}
                            {isTakeawayItemName(item.nombre_item_snapshot) && <Badge className="ml-2 bg-amber-500 text-[10px]">PARA LLEVAR</Badge>}
                          </span>
                          <span className="font-medium">{formatCurrency(item.precio_unitario * item.cantidad)}</span>
                        </div>
                      ))}
                    </div>

                    <div className="border-t pt-3 flex justify-between items-center">
                      <span className="text-lg font-bold">TOTAL:</span>
                      <span className="text-2xl font-bold text-amber-600">{formatCurrency(order.total)}</span>
                    </div>

                    <div className="flex space-x-2">
                      <Button
                        className="flex-1 bg-green-600 hover:bg-green-700 text-lg py-6"
                        onClick={() => openPaymentDialog(order)}
                      >
                        <CheckCircle className="mr-2 h-5 w-5" /> Cobrado
                      </Button>
                      <Button
                        variant="outline"
                        className="py-6"
                        onClick={() => handleRegresarACobrar(order.id)}
                        title="Regresar a A Cobrar"
                      >
                        <X className="h-5 w-5" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>

            {ordersPendientes.length === 0 && (
              <Card>
                <CardContent className="py-12 text-center">
                  <Clock className="h-12 w-12 text-gray-400 mx-auto mb-3" />
                  <p className="text-gray-600">No hay pedidos pendientes</p>
                </CardContent>
              </Card>
            )}
          </TabsContent>

          <TabsContent value="cobrados">
            <div className="relative mb-4 max-w-lg">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <Input
                value={searchCobrados}
                onChange={(event) => { setSearchCobrados(event.target.value); setVisibleCobrados(30) }}
                placeholder="Buscar por mesa, nombre de factura o monto..."
                aria-label="Buscar pedidos cobrados por mesa, nombre de factura o monto"
                className="pl-9"
              />
            </div>
            {/* Header con botón de exportar */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div className="flex items-center space-x-2">
                <Calendar className="h-5 w-5 text-gray-500" />
                <span className="text-gray-600">Últimos 2 meses</span>
                <Badge variant="outline">{ordersCobrados.length} pedidos</Badge>
              </div>
              <Button
                onClick={exportDailySalesToExcel}
                disabled={historyLoading || historyError}
                className="bg-green-600 hover:bg-green-700"
              >
                <Download className="mr-2 h-4 w-4" />
                Exportar Ventas del Día (Excel)
              </Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredCobrados.slice(0, visibleCobrados).map(order => (
                <Card key={order.id} className="border border-gray-200 hover:shadow-md transition-shadow">
                  <CardHeader className="bg-gradient-to-r from-gray-50 to-green-50 pb-2">
                    <div className="flex items-start justify-between">
                      <div>
                        <CardTitle className="text-lg">{getOrderClientName(order)}</CardTitle>
                        <p className="text-sm text-gray-600 mt-1">
                          {order.fecha_pago ? 'Pagado:' : 'Creado (sin fecha de pago):'} {new Date(order.fecha_pago || order.created_at).toLocaleString('es-PY', { timeZone: 'America/Asuncion' })}
                        </p>
                      </div>
                      <Badge className="bg-green-500">PAGADO</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="pt-4 space-y-3">
                    <div className="space-y-1 text-sm">
                      <div className="flex justify-between">
                        <span className="text-gray-600">Tipo:</span>
                        <span className="font-medium">{order.tipo}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-gray-600">Método:</span>
                        <Badge variant="outline">{paymentMethodLabel(order.metodo_pago)}</Badge>
                      </div>
                      {order.mesa && (
                        <div className="flex justify-between">
                          <span className="text-gray-600">Mesa:</span>
                          <span className="font-medium">{order.mesa}</span>
                        </div>
                      )}
                    </div>

                    {/* Productos vendidos */}
                    <div className="border-t pt-2">
                      <p className="text-xs font-semibold text-gray-700 mb-2 flex items-center">
                        <FileText className="h-3 w-3 mr-1" />
                        Productos vendidos:
                      </p>
                      <div className="space-y-1 max-h-32 overflow-y-auto bg-gray-50 p-2 rounded">
                        {order.order_items?.map(item => (
                          <div key={item.id} className={`flex justify-between gap-2 text-xs ${isTakeawayItemName(item.nombre_item_snapshot) ? 'bg-amber-100 px-2 py-1 rounded border-l-4 border-amber-500 text-amber-800 font-bold' : ''}`}>
                            <span className={isTakeawayItemName(item.nombre_item_snapshot) ? '' : 'text-gray-700'}>
                              {item.cantidad}x {getDisplayItemName(item.nombre_item_snapshot)}
                              {isTakeawayItemName(item.nombre_item_snapshot) && <Badge className="ml-2 bg-amber-500 text-[10px]">PARA LLEVAR</Badge>}
                            </span>
                            <span className="font-medium">{formatCurrency(item.precio_unitario * item.cantidad)}</span>
                          </div>
                        ))}
                        {(!order.order_items || order.order_items.length === 0) && (
                          <p className="text-xs text-gray-400 italic">Sin detalles</p>
                        )}
                      </div>
                    </div>

                    <div className="border-t pt-2 space-y-1">
                      {Number(order.propina) > 0 && (
                        <>
                          <div className="flex justify-between text-sm">
                            <span>Consumo</span><span>{formatCurrency(order.total)}</span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span>Propina</span><span>{formatCurrency(order.propina)}</span>
                          </div>
                        </>
                      )}
                      <div className="flex justify-between items-center">
                        <span className="font-bold">Total cobrado</span>
                        <span className="text-xl font-bold text-green-600">{formatCurrency(collectedAmount(order))}</span>
                      </div>
                    </div>

                    <Button
                      onClick={() => handleDownloadFacturaCobrada(order)}
                      className="w-full bg-blue-600 hover:bg-blue-700 text-white"
                      size="sm"
                    >
                      <Printer className="mr-2 h-4 w-4" />
                      Descargar Factura
                    </Button>
                  </CardContent>
                </Card>
              ))}
            </div>

            {historyError && <p role="alert" className="my-3 text-sm text-amber-700">No se pudo actualizar todo el historial. Volvé a intentar. <Button variant="outline" size="sm" onClick={loadOrders}>Actualizar</Button></p>}
            {historyLoading && <p role="status" className="py-3 text-sm text-gray-600">Cargando historial de facturas...</p>}
            {filteredCobrados.length > visibleCobrados && (
              <div className="flex flex-col items-center gap-2 py-4">
                <span className="text-sm text-gray-600">Mostrando {visibleCobrados} de {filteredCobrados.length} pedidos</span>
                <Button variant="outline" onClick={() => setVisibleCobrados(current => current + 30)}>Ver más cobrados</Button>
              </div>
            )}
            {!historyLoading && !historyError && filteredCobrados.length === 0 && (
              <Card>
                <CardContent className="py-12 text-center">
                  <CheckCircle className="h-12 w-12 text-gray-400 mx-auto mb-3" />
                  <p className="text-gray-600">{searchCobrados ? 'No se encontraron pedidos cobrados' : 'No hay pedidos cobrados en los últimos 2 meses'}</p>
                </CardContent>
              </Card>
            )}
          </TabsContent>

          {/* Pestaña Cobro Rápido */}
          <TabsContent value="rapido">
            <CobroRapidoSection
              restaurant={restaurant}
              formatCurrency={formatCurrency}
              onOrderCreated={(order) => {
                // Cuando se crea el pedido desde cobro rápido, abrir diálogo de pago
                openPaymentDialog(order)
                loadOrders() // Recargar para que aparezca en "A Cobrar"
              }}
            />
          </TabsContent>
        </Tabs>
        </div>
      </div>

      {/* Dialog de Pago */}
      <Dialog open={paymentDialogOpen} onOpenChange={(open) => !processingPayment && setPaymentDialogOpen(open)}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Procesar Pago</DialogTitle>
            </DialogHeader>

            {selectedOrder && (
              <fieldset disabled={processingPayment||checkingRequest} className="min-w-0 space-y-4" aria-label="Datos del cobro">
                {checkingRequest&&<p role="status">Consultando solicitud de la mesa…</p>}
                {requestError&&<p role="alert" className="bg-amber-50 text-amber-900 p-3 text-sm">No se pudo leer la solicitud. {requestError} Verificá los datos con el cliente.</p>}
                {tableRequest&&<div className="p-3 text-sm text-blue-900 bg-blue-50 rounded-lg"><b>Mesa {selectedOrder.mesa} · {methods[tableRequest.metodo]}</b>
                 <p>{tableRequest.ruc?'Factura solicitada. ':''}{tableRequest.metodo.startsWith('TARJETA')?'Llevar POS. ':tableRequest.metodo==='QR'?'Llevar QR. ':''}Verificá los datos y confirmá el pago solo después de recibirlo.</p>
                </div>}
                <datalist id="clientes-registrados">
                  {registeredCustomers.map((customer) => (
                    <option key={customer.id} value={customer.nombre || ''}>
                      {customer.ruc ? `RUC: ${customer.ruc}` : ''}
                    </option>
                  ))}
                </datalist>

                <div className="bg-orange-50 p-4 rounded-lg">
                  <p className="text-sm text-gray-600 mb-2">Pedido #{selectedOrder.id.slice(0, 8)}</p>
                  <div className="flex justify-between items-center">
                    <span className="text-lg font-semibold">Subtotal:</span>
                    <span className="text-xl font-bold">{formatCurrency(selectedOrder.total)}</span>
                  </div>
                </div>

                {/* Solo mostrar campos de cliente si NO está activada la factura */}
                {!paymentForm.generar_factura && (
                  <>
                    <div className="space-y-2">
                      <Label>Nombre del Cliente (opcional)</Label>
                      <CustomerSearchInput
                        restaurantId={restaurant?.id}
                        value={paymentForm.customer_nombre}
                        onChange={handleCustomerNameChange}
                        onSelect={handleCustomerSelect}
                        searchBy="all"
                        placeholder="Juan Pérez"
                      />
                      <p className="text-xs text-gray-500">
                        Seleccioná un cliente registrado para completar automáticamente teléfono y RUC.
                      </p>
                    </div>

                    <div className="space-y-2">
                      <Label>Teléfono/WhatsApp (opcional)</Label>
                      <Input
                        value={paymentForm.customer_telefono}
                        onChange={(e) => setPaymentForm({...paymentForm, customer_telefono: e.target.value})}
                        placeholder="+595 900 000 000"
                      />
                    </div>

                    <div className="flex items-center space-x-2">
                      <Checkbox
                        checked={paymentForm.acepta_promociones}
                        onCheckedChange={(checked) => setPaymentForm({...paymentForm, acepta_promociones: checked})}
                      />
                      <Label>Acepta recibir promociones por WhatsApp</Label>
                    </div>
                  </>
                )}

                {/* Opciones de Factura y Recibo */}
                <div className="border-t pt-4 space-y-3">
                  {/* Opción Recibo */}
                  <div className="flex items-center justify-between p-3 bg-green-50 rounded-lg">
                    <div className="flex items-center space-x-2">
                      <Receipt className="h-5 w-5 text-green-600" />
                      <Label className="font-semibold cursor-pointer">Generar Recibo</Label>
                    </div>
                    <Checkbox
                      checked={paymentForm.generar_recibo}
                      onCheckedChange={(checked) => setPaymentForm({
                        ...paymentForm,
                        generar_recibo: checked,
                        generar_factura: checked ? false : paymentForm.generar_factura
                      })}
                    />
                  </div>

                  {/* Opción Factura */}
                  <div className="flex items-center justify-between p-3 bg-blue-50 rounded-lg">
                    <div className="flex items-center space-x-2">
                      <FileText className="h-5 w-5 text-blue-600" />
                      <Label className="font-semibold cursor-pointer">Generar Factura</Label>
                    </div>
                    <Checkbox
                      checked={paymentForm.generar_factura}
                      onCheckedChange={(checked) => setPaymentForm({
                        ...paymentForm,
                        generar_factura: checked,
                        generar_recibo: checked ? false : paymentForm.generar_recibo
                      })}
                    />
                  </div>
                </div>

                {/* Campos de Factura */}
                {paymentForm.generar_factura && (
                  <div className="space-y-3 border border-blue-200 p-4 rounded-lg bg-blue-50/50">
                    <p className="text-sm font-semibold text-blue-800 mb-2">📋 Datos para la Factura</p>

                    <div className="space-y-2">
                      <Label>RUC / C.I. N° *</Label>
                      <Input
                        value={paymentForm.factura_ruc}
                        onChange={(e) => setPaymentForm({...paymentForm, factura_ruc: e.target.value})}
                        onBlur={(e) => buscarClientePorRUC(e.target.value)}
                        placeholder="12345678-9"
                        className="bg-white"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label>Nombre / Razón Social *</Label>
                      <CustomerSearchInput
                        restaurantId={restaurant?.id}
                        value={paymentForm.factura_nombre}
                        onChange={handleInvoiceNameChange}
                        onSelect={handleInvoiceCustomerSelect}
                        searchBy="all"
                        placeholder="JUAN PÉREZ"
                        inputClassName="bg-white"
                      />
                    </div>

                    <div className="text-xs text-gray-600 bg-white p-2 rounded border">
                      <span className="font-semibold">Condición de Venta:</span> CONTADO
                    </div>
                  </div>
                )}

                {/* Sistema de Cupones */}
                <div className="border-t pt-4 space-y-3">
                  <Label className="flex items-center">
                    <Tag className="mr-2 h-4 w-4" /> Aplicar Cupón
                  </Label>
                  <div className="flex space-x-2">
                    <Input
                      value={paymentForm.cupon_codigo}
                      onChange={(e) => setPaymentForm({...paymentForm, cupon_codigo: e.target.value})}
                      placeholder="Código del cupón"
                      disabled={!!appliedCoupon}
                      className="uppercase"
                    />
                    {!appliedCoupon ? (
                      <Button
                        variant="outline"
                        onClick={validateAndApplyCoupon}
                        disabled={couponLoading}
                      >
                        {couponLoading ? 'Validando...' : 'Aplicar'}
                      </Button>
                    ) : (
                      <Button
                        variant="destructive"
                        onClick={() => {
                          setAppliedCoupon(null)
                          setPaymentForm({...paymentForm, cupon_codigo: ''})
                        }}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    )}
                  </div>

                  {appliedCoupon && (
                    <div className="bg-green-50 border border-green-200 p-3 rounded-lg">
                      <p className="font-semibold text-green-800 flex items-center">
                        <Tag className="mr-2 h-4 w-4" /> Cupón "{appliedCoupon.codigo}" aplicado
                      </p>
                      <p className="text-sm text-green-700">
                        Descuento: {appliedCoupon.tipo === 'PORCENTAJE'
                          ? `${appliedCoupon.valor}%`
                          : formatCurrency(appliedCoupon.valor)}
                      </p>
                    </div>
                  )}
                </div>

                <div className="border-t pt-4 space-y-2">
                  <div className="flex min-h-8 flex-wrap items-center justify-between gap-1">
                    <Label htmlFor="propina" className="flex items-center">
                      <Coins aria-hidden="true" className="mr-2 h-4 w-4" />
                      Propina (opcional)
                    </Label>
                    {tipInput && (
                      <Button type="button" size="sm" variant="ghost" onClick={() => setTipInput('')}>
                        Quitar propina
                      </Button>
                    )}
                  </div>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-500 pointer-events-none">
                      {currency === 'PYG' ? 'Gs' : currency}
                    </span>
                    <Input
                      id="propina"
                      type="text"
                      inputMode={currency === 'PYG' ? 'numeric' : 'decimal'}
                      autoComplete="off"
                      placeholder={currency === 'PYG' ? '0' : '0,00'}
                      value={tipInput}
                      onChange={(event) => setTipInput(event.target.value)}
                      aria-invalid={invalidTip}
                      aria-describedby={invalidTip ? 'propina-error' : undefined}
                      className="pl-14 text-right font-semibold tabular-nums aria-invalid:border-red-500"
                    />
                  </div>
                  {invalidTip && (
                    <p id="propina-error" role="alert" className="text-sm text-red-600">
                      {currency === 'PYG'
                        ? 'Ingresá un importe de 0 a 99.999.999 Gs, sin decimales.'
                        : 'Ingresá de 0 a 99999999,99 con hasta dos decimales.'}
                    </p>
                  )}
                  {!invalidTip && (appliedCoupon || amounts.tip > 0) && (
                    <div className="bg-orange-50 p-3 rounded-lg space-y-1 tabular-nums" aria-live="polite">
                      <div className="flex justify-between text-sm">
                        <span>Subtotal</span><span>{formatCurrency(selectedOrder.total)}</span>
                      </div>
                      {appliedCoupon && (
                        <div className="flex justify-between text-sm text-green-700 font-semibold">
                          <span>Descuento</span><span>−{formatCurrency(amounts.discount)}</span>
                        </div>
                      )}
                      {amounts.tip > 0 && (
                        <div className="flex justify-between text-sm">
                          <span>Propina</span><span>+{formatCurrency(amounts.tip)}</span>
                        </div>
                      )}
                      <div className="flex flex-wrap justify-between gap-x-2 font-bold text-lg border-t pt-1">
                        <span>Total a cobrar</span>
                        <span className="text-orange-700">{formatCurrency(amounts.due)}</span>
                      </div>
                    </div>
                  )}
                  {paymentForm.generar_factura && amounts.tip > 0 && (
                    <p className="text-xs text-gray-600">La propina se cobra aparte y no se incluye en la factura.</p>
                  )}
                </div>

                {tableRequest && paymentForm.generar_factura && (
                  <div className="space-y-2">
                    <Button type="button" variant="outline" className="w-full"
                      disabled={!paymentForm.factura_ruc.trim()||!paymentForm.factura_nombre.trim()||invalidTip}
                      onClick={()=>handleDownloadFacturaCobrada({...selectedOrder,total:amounts.total,
                        factura_ruc:paymentForm.factura_ruc,factura_nombre:paymentForm.factura_nombre,
                        factura_condicion:paymentForm.factura_condicion,fecha_pago:new Date().toISOString()},true)}>
                      <FileText className="w-4 h-4 mr-2"/>Preparar factura para llevar
                    </Button>
                    <p className="text-xs text-slate-600">Descarga el PDF sin registrar el pago. Revisá el descuento antes de imprimir. Al cobrar se descarga otra copia.</p>
                  </div>
                )}
                {/* Método de Pago */}
                <div className="space-y-2 border-t pt-4">
                  <Label>Método de Pago *</Label>
                  <Select value={paymentForm.metodo_pago} onValueChange={(val) => setPaymentForm({...paymentForm, metodo_pago: val, monto_recibido: ''})}>
                    <SelectTrigger>
                      <SelectValue placeholder="Seleccionar método" />
                    </SelectTrigger>
                    <SelectContent>
                      {checkoutPaymentMethods.map(({ value, label }) => (
                        <SelectItem key={value} value={value}>{label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {/* Pago MIXTO - Inputs para efectivo y tarjeta/QR */}
                {paymentForm.metodo_pago === 'MIXTO' && (
                  <div className="space-y-3 p-4 bg-purple-50 border border-purple-200 rounded-lg">
                    <div className="flex items-center space-x-2">
                      <CreditCard className="h-5 w-5 text-purple-600" />
                      <Label className="font-semibold text-purple-800">Dividir Pago</Label>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <Label className="text-sm flex items-center">
                          <Coins className="h-3 w-3 mr-1" /> Efectivo
                        </Label>
                        <Input
                          type="number"
                          value={paymentForm.monto_efectivo}
                          onChange={(e) => setPaymentForm({...paymentForm, monto_efectivo: e.target.value})}
                          placeholder="0"
                          className="bg-white font-bold"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-sm flex items-center">
                          <CreditCard className="h-3 w-3 mr-1" /> QR / Tarjeta
                        </Label>
                        <Input
                          type="number"
                          value={paymentForm.monto_tarjeta}
                          onChange={(e) => setPaymentForm({...paymentForm, monto_tarjeta: e.target.value})}
                          placeholder="0"
                          className="bg-white font-bold"
                        />
                      </div>
                    </div>

                    {!invalidTip && (
                      <div className="bg-white p-3 rounded-lg border">
                        <div className="flex justify-between text-sm mb-1">
                          <span>Total a pagar:</span>
                          <span className="font-semibold">{formatCurrency(amounts.due)}</span>
                        </div>
                        <div className="flex justify-between text-sm mb-1">
                          <span>Suma ingresada:</span>
                          <span className="font-semibold">{formatCurrency(mixedPaid)}</span>
                        </div>
                        <div className={`flex justify-between text-sm pt-2 border-t font-bold ${mixedDifference < 0 ? 'text-red-600' : mixedDifference > 0 ? 'text-amber-600' : 'text-green-600'}`}>
                          <span>{mixedDifference < 0 ? 'Falta' : mixedDifference > 0 ? 'Vuelto' : '✓ Coincide'}</span>
                          <span>{mixedDifference === 0 ? 'OK' : formatCurrency(Math.abs(mixedDifference))}</span>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Calculadora de Vuelto - Solo para Efectivo */}
                {paymentForm.metodo_pago === 'EFECTIVO' && (
                  <div className="space-y-3 p-4 bg-yellow-50 border border-yellow-200 rounded-lg">
                    <div className="flex items-center space-x-2">
                      <Coins className="h-5 w-5 text-yellow-600" />
                      <Label className="font-semibold text-yellow-800">Calcular Vuelto</Label>
                    </div>

                    <div className="space-y-2">
                      <Label className="text-sm">Monto Recibido ({currency === 'PYG' ? 'Gs' : currency})</Label>
                      <Input
                        type="number"
                        value={paymentForm.monto_recibido}
                        onChange={(e) => setPaymentForm({...paymentForm, monto_recibido: e.target.value})}
                        placeholder="Ej: 50000"
                        className="bg-white text-lg font-bold"
                      />
                    </div>

                    {!invalidTip && paymentForm.monto_recibido && (
                      <div className="bg-white p-3 rounded-lg border">
                        <div className="flex justify-between text-sm mb-1">
                          <span>Total a pagar:</span>
                          <span className="font-semibold">{formatCurrency(amounts.due)}</span>
                        </div>
                        <div className="flex justify-between text-sm mb-2">
                          <span>Monto recibido:</span>
                          <span className="font-semibold">{formatCurrency(parseFloat(paymentForm.monto_recibido) || 0)}</span>
                        </div>
                        <div className={`flex justify-between text-lg font-bold pt-2 border-t ${change >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                          <span>VUELTO:</span>
                          <span>{formatCurrency(Math.abs(change))} {change < 0 ? '(Falta)' : ''}</span>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <Button
                  className="w-full h-auto min-h-12 whitespace-normal hover:opacity-90 py-3 text-base"
                  style={{ backgroundColor: themeColors.secondary }}
                  onClick={handleProcessPayment}
                  disabled={processingPayment || invalidTip || couponLoading || (paymentForm.generar_factura && (!paymentForm.factura_ruc || !paymentForm.factura_nombre))}
                >
                  {processingPayment ? 'Procesando…' : invalidTip ? 'Revisá la propina' : (
                    <>
                      {paymentForm.generar_factura ? <FileText /> : paymentForm.generar_recibo ? <Receipt /> : <CreditCard />}
                      <span>
                        Procesar Pago - {formatCurrency(amounts.due)}
                        {paymentForm.generar_factura && ' y Descargar Factura'}
                        {paymentForm.generar_recibo && ' e Imprimir Recibo'}
                      </span>
                    </>
                  )}
                </Button>
              </fieldset>
            )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

// Componente separado para Cobro Rápido
function CobroRapidoSection({ restaurant, formatCurrency, onOrderCreated }) {
  const [menuItems, setMenuItems] = useState([])
  const [categories, setCategories] = useState([])
  const [searchTerm, setSearchTerm] = useState('')
  const [selectedCategory, setSelectedCategory] = useState(null)
  const [cart, setCart] = useState([])
  const [procesando, setProcesando] = useState(false)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    if (restaurant?.id) {
      loadProducts()
    }
  }, [restaurant?.id])

  const loadProducts = async () => {
    if (!restaurant?.id) {
      console.log('No restaurant ID for cobro rapido')
      setIsLoading(false)
      return
    }

    try {
      console.log('Loading products for restaurant:', restaurant.id)

      const { data: cats, error: catsError } = await supabase
        .from('menu_categories')
        .select('*')
        .eq('restaurant_id', restaurant.id)

      if (catsError) {
        console.error('Error loading categories:', catsError)
      }

      const { data: items, error: itemsError } = await supabase
        .from('menu_items')
        .select('*')
        .eq('restaurant_id', restaurant.id)
        .eq('disponible', true)

      if (itemsError) {
        console.error('Error loading items:', itemsError)
      }

      // Agregar nombre de categoría manualmente
      const itemsWithCategory = (items || []).map(item => ({
        ...item,
        menu_categories: (cats || []).find(c => c.id === item.category_id) || null
      }))

      console.log('Loaded items:', items?.length, 'categories:', cats?.length)
      setMenuItems(itemsWithCategory)
      setCategories(cats || [])
    } catch (e) {
      console.error('Error in loadProducts:', e)
    }
    setIsLoading(false)
  }

  const filteredProducts = menuItems.filter(item => {
    const matchesSearch = !searchTerm ||
      item.nombre.toLowerCase().includes(searchTerm.toLowerCase())
    const matchesCategory = !selectedCategory || selectedCategory === 'all' || item.category_id === selectedCategory
    return matchesSearch && matchesCategory
  })

  const addToCart = (product) => {
    const existing = cart.find(i => i.id === product.id)
    if (existing) {
      setCart(cart.map(i => i.id === product.id ? {...i, cantidad: i.cantidad + 1} : i))
    } else {
      setCart([...cart, { ...product, cantidad: 1 }])
    }
    toast.success(`${product.nombre} agregado`)
  }

  const updateQuantity = (id, delta) => {
    setCart(cart.map(item => {
      if (item.id === id) {
        const newQty = item.cantidad + delta
        return newQty > 0 ? { ...item, cantidad: newQty } : item
      }
      return item
    }).filter(i => i.cantidad > 0))
  }

  const removeFromCart = (id) => {
    setCart(cart.filter(i => i.id !== id))
  }

  const total = cart.reduce((sum, item) => sum + (parseFloat(item.precio_base) * item.cantidad), 0)

  const handleProcederACobro = async () => {
    if (cart.length === 0) {
      toast.error('Agrega productos al carrito')
      return
    }

    setProcesando(true)
    try {
      // Crear pedido como ENTREGADO (listo para cobrar)
      const { data: order, error: orderError } = await supabase
        .from('orders')
        .insert({
          restaurant_id: restaurant.id,
          tipo: 'PARA_LLEVAR',
          estado: 'ENTREGADO',
          subtotal: total,
          total: total,
          origen: 'COBRO_RAPIDO'
        })
        .select()
        .single()

      if (orderError) throw orderError

      // Crear items del pedido
      const orderItems = cart.map(item => ({
        order_id: order.id,
        menu_item_id: item.id,
        nombre_item_snapshot: item.nombre,
        precio_unitario: parseFloat(item.precio_base),
        cantidad: item.cantidad,
        total_item: parseFloat(item.precio_base) * item.cantidad
      }))

      const { error: itemsError } = await supabase
        .from('order_items')
        .insert(orderItems)

      if (itemsError) throw itemsError

      // Obtener el pedido completo con items para el diálogo de pago
      const { data: completeOrder } = await supabase
        .from('orders')
        .select('*, order_items(*)')
        .eq('id', order.id)
        .single()

      // Limpiar carrito y llamar al callback para abrir diálogo de pago
      setCart([])
      setProcesando(false)

      // Llamar al callback del componente padre para abrir el diálogo de pago
      if (onOrderCreated) {
        onOrderCreated(completeOrder)
      }

      toast.success('Pedido creado. Procede con el cobro.')
    } catch (error) {
      console.error('Error en cobro rápido:', error)
      toast.error('Error al crear el pedido: ' + (error.message || 'Error desconocido'))
      setProcesando(false)
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      {/* Panel de productos */}
      <div className="lg:col-span-2 space-y-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center text-green-700">
              <Coins className="h-5 w-5 mr-2" />
              Seleccionar Productos
              {isLoading && <span className="ml-2 text-sm text-gray-400">(Cargando...)</span>}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-2 mb-4">
              <Input
                placeholder="Buscar producto..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="flex-1 min-w-[200px]"
              />
              <Select value={selectedCategory || 'all'} onValueChange={(val) => setSelectedCategory(val === 'all' ? null : val)}>
                <SelectTrigger className="w-[180px]">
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

            {isLoading ? (
              <div className="text-center py-8 text-gray-400">Cargando productos...</div>
            ) : menuItems.length === 0 ? (
              <div className="text-center py-8 text-gray-400">
                No hay productos en el menú. Agrega productos desde la sección Menú.
              </div>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2 max-h-[400px] overflow-y-auto">
                {filteredProducts.map(product => (
                  <button
                    key={product.id}
                    onClick={() => addToCart(product)}
                    className="p-3 bg-white border rounded-lg hover:bg-green-50 hover:border-green-400 transition-all text-left"
                  >
                    <p className="font-medium text-sm truncate">{product.nombre}</p>
                    <p className="text-green-600 font-bold">{formatCurrency(product.precio_base)}</p>
                  </button>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Carrito de cobro rápido */}
      <div className="space-y-4">
        <Card className="border-2 border-green-400">
          <CardHeader className="bg-green-50 pb-2">
            <CardTitle className="text-green-700">🛒 Carrito Rápido</CardTitle>
          </CardHeader>
          <CardContent className="pt-4">
            {cart.length === 0 ? (
              <p className="text-center text-gray-400 py-6">Selecciona productos para cobrar</p>
            ) : (
              <div className="space-y-2 max-h-[250px] overflow-y-auto">
                {cart.map(item => (
                  <div key={item.id} className="flex items-center justify-between bg-gray-50 p-2 rounded">
                    <div className="flex-1">
                      <p className="font-medium text-sm">{item.nombre}</p>
                      <p className="text-xs text-gray-500">{formatCurrency(item.precio_base)} c/u</p>
                    </div>
                    <div className="flex items-center space-x-1">
                      <Button size="sm" variant="outline" className="h-7 w-7 p-0" onClick={() => updateQuantity(item.id, -1)}>-</Button>
                      <span className="w-6 text-center font-bold">{item.cantidad}</span>
                      <Button size="sm" variant="outline" className="h-7 w-7 p-0" onClick={() => updateQuantity(item.id, 1)}>+</Button>
                      <Button size="sm" variant="destructive" className="h-7 w-7 p-0 ml-1" onClick={() => removeFromCart(item.id)}>
                        <X className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="border-t mt-4 pt-4 space-y-3">
              <div className="flex justify-between text-xl font-bold">
                <span>TOTAL:</span>
                <span className="text-green-600">{formatCurrency(total)}</span>
              </div>

              <p className="text-xs text-gray-500 text-center">
                Al hacer clic se creará el pedido y se abrirá la ventana de cobro completa
              </p>

              <Button
                className="w-full bg-green-500 hover:bg-green-600 py-6 text-lg"
                onClick={handleProcederACobro}
                disabled={cart.length === 0 || procesando}
              >
                {procesando ? 'Creando pedido...' : `⚡ Proceder a Cobrar ${formatCurrency(total)}`}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
