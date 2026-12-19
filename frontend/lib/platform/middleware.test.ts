import { routeForHost } from './middleware'

const DOMAIN = 'example.test'

describe('routeForHost', () => {
  it('/ on an organisation host redirects to bottlenecks', () => {
    expect(routeForHost('meridian.example.test', '/', DOMAIN)).toEqual({ redirect: '/insights/bottlenecks' })
  })

  it('/ on the staff host redirects to /staff', () => {
    expect(routeForHost('staff.example.test:3000', '/', DOMAIN)).toEqual({ redirect: '/staff' })
  })

  it('/staff on an organisation host gives notFound', () => {
    expect(routeForHost('meridian.example.test', '/staff', DOMAIN)).toEqual({ notFound: true })
    expect(routeForHost('meridian.example.test', '/staff/organisations/new', DOMAIN)).toEqual({ notFound: true })
  })

  it('/items on the staff host gives notFound', () => {
    expect(routeForHost('staff.example.test', '/items', DOMAIN)).toEqual({ notFound: true })
    expect(routeForHost('staff.example.test', '/items/abc', DOMAIN)).toEqual({ notFound: true })
    expect(routeForHost('staff.example.test', '/insights/bottlenecks', DOMAIN)).toEqual({ notFound: true })
  })

  it('passes everything else through', () => {
    expect(routeForHost('example.test', '/', DOMAIN)).toEqual({})
    expect(routeForHost('localhost:3000', '/', 'localhost')).toEqual({})
    expect(routeForHost('meridian.example.test', '/items', DOMAIN)).toEqual({})
    expect(routeForHost('staff.example.test', '/staff', DOMAIN)).toEqual({})
    expect(routeForHost('staff.example.test', '/sign-in', DOMAIN)).toEqual({})
    expect(routeForHost('meridian.example.test', '/itemsx', DOMAIN)).toEqual({})
  })

  it('/staff on a host that names nothing gives notFound', () => {
    expect(routeForHost('localhost:3000', '/staff', 'localhost')).toEqual({ notFound: true })
  })
})
