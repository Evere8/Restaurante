'use client'
import {salon} from '@/lib/salon.mjs'

import { createContext, useContext, useState, useEffect } from 'react'
import { supabase } from '@/lib/supabase'
import { useRouter } from 'next/navigation'

const AuthContext = createContext({})

export const useAuth = () => useContext(AuthContext)

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null)
  const [restaurant, setRestaurant] = useState(null)
  const [loading, setLoading] = useState(true)
  const router = useRouter()

  useEffect(() => {
    checkUser()
  }, [])

  const checkUser = async () => {
    try {
      const savedUser = localStorage.getItem('crm_user')
      const savedRestaurant = localStorage.getItem('crm_restaurant')
      
      if (savedUser && savedRestaurant) {
        setUser(JSON.parse(savedUser))
        setRestaurant(JSON.parse(savedRestaurant))
      }
    } catch (error) {
      console.error('Error checking user:', error)
    } finally {
      setLoading(false)
    }
  }

  const login = async (email, password, userType = 'CAJERO') => {
    try {
      // La sesión nueva se comprueba en el servidor. El navegador recibe únicamente el perfil.
      const {user:userToSave,restaurant:rest} = await salon('login',{email,password,userType})
      setUser(userToSave)
      setRestaurant(rest)
      
      localStorage.setItem('crm_user', JSON.stringify(userToSave))
      localStorage.setItem('crm_restaurant', JSON.stringify(rest))

      return { success: true, user: userToSave }
    } catch (error) {
      console.error('Error en login:', error)
      return { success: false, error: error.message }
    }
  }

  const logout = async () => {
    try { await salon('logout') } catch { /* Siempre limpiar también la sesión local. */ }
    setUser(null)
    setRestaurant(null)
    localStorage.removeItem('crm_user')
    localStorage.removeItem('crm_restaurant')
    router.push('/login')
  }

  const reloadRestaurant = async () => {
    if (restaurant?.id) {
      const { data } = await supabase
        .from('restaurants')
        .select('*')
        .eq('id', restaurant.id)
        .single()
      
      if (data) {
        setRestaurant(data)
        localStorage.setItem('crm_restaurant', JSON.stringify(data))
      }
    }
  }

  const value = {
    user,
    restaurant,
    loading,
    login,
    logout,
    reloadRestaurant
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
