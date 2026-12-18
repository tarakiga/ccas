import { parseHost } from './host'

test('organisation subdomain with a port', () => {
  expect(parseHost('demo.localhost:3000', 'localhost')).toEqual({ kind: 'organisation', subdomain: 'demo' })
})

test('staff host', () => {
  expect(parseHost('staff.localhost', 'localhost')).toEqual({ kind: 'staff' })
  expect(parseHost('STAFF.localhost:3000', 'localhost')).toEqual({ kind: 'staff' })
})

test('bare platform domain gives none', () => {
  expect(parseHost('localhost', 'localhost')).toEqual({ kind: 'none' })
  expect(parseHost('localhost:3000', 'localhost')).toEqual({ kind: 'none' })
})

test('nested subdomains give none', () => {
  expect(parseHost('a.b.localhost', 'localhost')).toEqual({ kind: 'none' })
})

test('case is ignored', () => {
  expect(parseHost('DEMO.Example.com', 'example.com')).toEqual({ kind: 'organisation', subdomain: 'demo' })
})

test('hosts outside the platform domain, empty values and IPv6 literals give none', () => {
  expect(parseHost('demo.other.com', 'example.com')).toEqual({ kind: 'none' })
  expect(parseHost('notexample.com', 'example.com')).toEqual({ kind: 'none' })
  expect(parseHost('', 'example.com')).toEqual({ kind: 'none' })
  expect(parseHost('demo.example.com', '')).toEqual({ kind: 'none' })
  expect(parseHost('[::1]:3000', 'localhost')).toEqual({ kind: 'none' })
})

test('a trailing dot is ignored', () => {
  expect(parseHost('demo.example.com.', 'example.com')).toEqual({ kind: 'organisation', subdomain: 'demo' })
})
