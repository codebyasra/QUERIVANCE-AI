import { Link } from 'react-router-dom'
export default function NotFound() { return <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center"><h1 className="text-6xl font-extrabold text-brand">404</h1><p className="text-muted">This page doesn’t exist.</p><Link to="/" className="btn-primary">Go home</Link></div> }
