import Foundation
import Capacitor
import CoreLocation
import MapKit

@objc(NearbyPlacesPlugin)
public class NearbyPlacesPlugin: CAPPlugin, CAPBridgedPlugin, CLLocationManagerDelegate {

    public let identifier = "NearbyPlacesPlugin"
    public let jsName = "NearbyPlaces"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "search", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "searchCurrent", returnType: CAPPluginReturnPromise)
    ]

    private let searchTerms = [
        "restaurant",
        "coffee",
        "grocery",
        "supermarket",
        "convenience store",
        "store",
        "gas station",
        "pharmacy",
        "hardware",
        "department store",
        "clothing store",
        "electronics store",
        "cinema",
        "car rental",
        "gym",
        "hotel"
    ]

    private let rewardPoiCategories: [MKPointOfInterestCategory] = [
        MKPointOfInterestCategory(rawValue: "MKPOICategoryBakery"),
        MKPointOfInterestCategory(rawValue: "MKPOICategoryBrewery"),
        MKPointOfInterestCategory(rawValue: "MKPOICategoryCafe"),
        MKPointOfInterestCategory(rawValue: "MKPOICategoryFoodMarket"),
        MKPointOfInterestCategory(rawValue: "MKPOICategoryRestaurant"),
        MKPointOfInterestCategory(rawValue: "MKPOICategoryWinery"),
        MKPointOfInterestCategory(rawValue: "MKPOICategoryGasStation"),
        MKPointOfInterestCategory(rawValue: "MKPOICategoryEVCharger"),
        MKPointOfInterestCategory(rawValue: "MKPOICategoryPharmacy"),
        MKPointOfInterestCategory(rawValue: "MKPOICategoryStore"),
        MKPointOfInterestCategory(rawValue: "MKPOICategoryMovieTheater"),
        MKPointOfInterestCategory(rawValue: "MKPOICategoryTheater"),
        MKPointOfInterestCategory(rawValue: "MKPOICategoryHotel"),
        MKPointOfInterestCategory(rawValue: "MKPOICategoryFitnessCenter"),
        MKPointOfInterestCategory(rawValue: "MKPOICategoryCarRental"),
        MKPointOfInterestCategory(rawValue: "MKPOICategoryLaundry")
    ]

    private lazy var locationManager: CLLocationManager = {
        let manager = CLLocationManager()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.distanceFilter = kCLDistanceFilterNone
        return manager
    }()
    private var pendingCurrentCall: CAPPluginCall?
    private var pendingCurrentRadiusMeters: Double = 800
    private var pendingCurrentLimit: Int = 12
    private var pendingLocationTimeout: DispatchWorkItem?
    private let maxAcceptedLocationAge: TimeInterval = 25
    private let maxAcceptedLocationAccuracyMeters: CLLocationAccuracy = 650

    @objc func search(_ call: CAPPluginCall) {
        let latitude = call.getDouble("latitude")
        let longitude = call.getDouble("longitude")
        let radiusMeters = max(100.0, min(call.getDouble("radiusMeters") ?? 800.0, 2_000.0))
        let limit = max(1, min(call.getInt("limit") ?? 12, 24))

        guard let latitude, let longitude, CLLocationCoordinate2DIsValid(CLLocationCoordinate2D(latitude: latitude, longitude: longitude)) else {
            call.reject("A valid location is required for nearby search")
            return
        }

        let origin = CLLocation(latitude: latitude, longitude: longitude)
        searchPlaces(origin: origin, radiusMeters: radiusMeters, limit: limit) { places in
            call.resolve([
                "places": places.map { $0.dictionary },
                "latitude": latitude,
                "longitude": longitude,
                "accuracyMeters": NSNull()
            ])
        }
    }

    @objc func searchCurrent(_ call: CAPPluginCall) {
        let radiusMeters = max(100.0, min(call.getDouble("radiusMeters") ?? 800.0, 2_000.0))
        let limit = max(1, min(call.getInt("limit") ?? 12, 24))

        DispatchQueue.main.async {
            guard CLLocationManager.locationServicesEnabled() else {
                call.reject("Location Services are turned off.")
                return
            }

            self.pendingLocationTimeout?.cancel()
            self.pendingCurrentCall = call
            self.pendingCurrentRadiusMeters = radiusMeters
            self.pendingCurrentLimit = limit
            self.locationManager.desiredAccuracy = kCLLocationAccuracyBest

            let timeout = DispatchWorkItem { [weak self] in
                guard let self = self, let pending = self.pendingCurrentCall else { return }
                self.pendingCurrentCall = nil
                pending.reject("Location lookup timed out. Try again near a window or check Location Services.")
            }
            self.pendingLocationTimeout = timeout
            DispatchQueue.main.asyncAfter(deadline: .now() + 12.0, execute: timeout)

            switch self.locationManager.authorizationStatus {
            case .notDetermined:
                self.locationManager.requestWhenInUseAuthorization()
            case .authorizedAlways, .authorizedWhenInUse:
                self.locationManager.requestLocation()
            case .denied, .restricted:
                self.resolvePendingLocationError("Location access was denied.")
            @unknown default:
                self.resolvePendingLocationError("Location permission is unavailable.")
            }
        }
    }

    public func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard pendingCurrentCall != nil else { return }
        switch manager.authorizationStatus {
        case .authorizedAlways, .authorizedWhenInUse:
            manager.requestLocation()
        case .denied, .restricted:
            resolvePendingLocationError("Location access was denied.")
        case .notDetermined:
            break
        @unknown default:
            resolvePendingLocationError("Location permission is unavailable.")
        }
    }

    public func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        guard pendingCurrentCall != nil else { return }
        resolvePendingLocationError("We could not determine your current location.")
    }

    public func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let call = pendingCurrentCall else { return }

        let now = Date()
        let validLocation = locations
            .filter { location in
                CLLocationCoordinate2DIsValid(location.coordinate) &&
                location.horizontalAccuracy >= 0 &&
                now.timeIntervalSince(location.timestamp) <= maxAcceptedLocationAge
            }
            .sorted { left, right in
                let leftScore = left.horizontalAccuracy + now.timeIntervalSince(left.timestamp) * 8
                let rightScore = right.horizontalAccuracy + now.timeIntervalSince(right.timestamp) * 8
                return leftScore < rightScore
            }
            .first

        guard let location = validLocation else {
            resolvePendingLocationError("Current location is unavailable. Try again when the location indicator is active.")
            return
        }

        guard location.horizontalAccuracy <= maxAcceptedLocationAccuracyMeters else {
            resolvePendingLocationError("Location accuracy is too low right now. Try again closer to a window.")
            return
        }

        pendingLocationTimeout?.cancel()
        pendingLocationTimeout = nil
        pendingCurrentCall = nil

        let radius = pendingCurrentRadiusMeters
        let limit = pendingCurrentLimit
        searchPlaces(origin: location, radiusMeters: radius, limit: limit) { places in
            call.resolve([
                "places": places.map { $0.dictionary },
                "latitude": location.coordinate.latitude,
                "longitude": location.coordinate.longitude,
                "accuracyMeters": location.horizontalAccuracy
            ])
        }
    }

    private func resolvePendingLocationError(_ message: String) {
        pendingLocationTimeout?.cancel()
        pendingLocationTimeout = nil
        guard let call = pendingCurrentCall else { return }
        pendingCurrentCall = nil
        call.reject(message)
    }

    private func searchPlaces(origin: CLLocation, radiusMeters: Double, limit: Int, completion: @escaping ([NearbyPlace]) -> Void) {
        let region = MKCoordinateRegion(
            center: origin.coordinate,
            latitudinalMeters: radiusMeters * 2,
            longitudinalMeters: radiusMeters * 2
        )
        var placesByKey: [String: NearbyPlace] = [:]
        var didResolve = false

        func collect(_ items: [MKMapItem]) {
            for item in items {
                guard let name = item.name?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty else {
                    continue
                }

                let coordinate = item.placemark.coordinate
                guard CLLocationCoordinate2DIsValid(coordinate) else {
                    continue
                }

                let distance = origin.distance(from: CLLocation(latitude: coordinate.latitude, longitude: coordinate.longitude))
                guard distance <= radiusMeters + 35 else {
                    continue
                }

                let roundedLat = (coordinate.latitude * 100_000).rounded() / 100_000
                let roundedLon = (coordinate.longitude * 100_000).rounded() / 100_000
                let key = "\(name.lowercased())|\(roundedLat)|\(roundedLon)"
                let place = NearbyPlace(
                    id: key,
                    name: name,
                    categoryHint: categoryHint(for: item),
                    descriptor: descriptor(for: item),
                    distanceMeters: Int(distance.rounded()),
                    latitude: coordinate.latitude,
                    longitude: coordinate.longitude
                )

                if let existing = placesByKey[key] {
                    if place.distanceMeters < existing.distanceMeters {
                        placesByKey[key] = place
                    }
                } else {
                    placesByKey[key] = place
                }
            }
        }

        func resolveOnce() {
            guard !didResolve else { return }
            didResolve = true

            let places = placesByKey.values
                .sorted { $0.distanceMeters < $1.distanceMeters }
                .prefix(limit)

            completion(Array(places))
        }

        func runKeywordSearch(at index: Int) {
            guard !didResolve else { return }
            guard placesByKey.count < limit, index < searchTerms.count else {
                resolveOnce()
                return
            }

            let request = MKLocalSearch.Request()
            request.naturalLanguageQuery = searchTerms[index]
            request.region = region
            if #available(iOS 13.0, *) {
                request.resultTypes = .pointOfInterest
                request.pointOfInterestFilter = MKPointOfInterestFilter(including: rewardPoiCategories)
            }

            MKLocalSearch(request: request).start { response, _ in
                DispatchQueue.main.async {
                    guard !didResolve else { return }
                    collect(response?.mapItems ?? [])
                    runKeywordSearch(at: index + 1)
                }
            }
        }

        func runSearch() {
            if #available(iOS 14.0, *) {
                let request = MKLocalPointsOfInterestRequest(center: origin.coordinate, radius: radiusMeters)
                request.pointOfInterestFilter = MKPointOfInterestFilter(including: rewardPoiCategories)
                MKLocalSearch(request: request).start { response, _ in
                    DispatchQueue.main.async {
                        guard !didResolve else { return }
                        collect(response?.mapItems ?? [])
                        if placesByKey.count >= min(limit, 4) {
                            resolveOnce()
                        } else {
                            runKeywordSearch(at: 0)
                        }
                    }
                }
            } else {
                runKeywordSearch(at: 0)
            }
        }

        runSearch()

        DispatchQueue.main.asyncAfter(deadline: .now() + 9.0) {
            resolveOnce()
        }
    }

    private func categoryHint(for item: MKMapItem) -> String? {
        if #available(iOS 13.0, *) {
            return item.pointOfInterestCategory?.rawValue
        }
        return nil
    }

    private func descriptor(for item: MKMapItem) -> String? {
        guard let hint = categoryHint(for: item) else {
            return nil
        }

        return hint
            .replacingOccurrences(of: "MKPOICategory", with: "")
            .replacingOccurrences(of: "_", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

private struct NearbyPlace {
    let id: String
    let name: String
    let categoryHint: String?
    let descriptor: String?
    let distanceMeters: Int
    let latitude: Double
    let longitude: Double

    var dictionary: [String: Any] {
        [
            "id": id,
            "name": name,
            "categoryHint": categoryHint as Any,
            "descriptor": descriptor as Any,
            "distanceMeters": distanceMeters,
            "latitude": latitude,
            "longitude": longitude
        ]
    }
}
