import axios from 'axios';

import { getGraphToken } from "./tokenService";
import { graphConfig } from "./authConfig";

const graph = axios.create();

graph.interceptors.request.use(
  async config => {
    const token = await getGraphToken();

    config.headers['Authorization'] = `Bearer ${token}`;

    return config;
  },
  error => {
    return Promise.reject(error);
});

// OData string literals are single-quoted, so a quote in the value must be doubled (O'Brien -> 'O''Brien')
const odataString = (value) => `'${String(value).replace(/'/g, "''")}'`;

export function callMsGraphUsersFilter(nameFilter = "") {
  var url = new URL(graphConfig.graphUsersEndpoint);
  var urlParams = url.searchParams;

  if(nameFilter !== "") {
    urlParams.append('$filter', `startsWith(userPrincipalName,${odataString(nameFilter)}) OR startsWith(displayName, ${odataString(nameFilter)})`);
  }

  urlParams.append('$orderby', 'displayName');
  urlParams.append('$count', true);

  return graph
    .get(url, {
      headers: {
        ConsistencyLevel: 'eventual'
      }
    })
    .then(response => response.data)
    .catch(error => {
      console.log("ERROR CALLING MSGRAPH USERS FILTER");
      console.log(error);
      throw error;
    });
}

export function callMsGraphPrincipalsFilter(nameFilter = "") {
  var url = new URL(graphConfig.graphPrincipalsEndpoint);
  var urlParams = url.searchParams;

  if(nameFilter !== "") {
    urlParams.append('$filter', `startsWith(displayName,${odataString(nameFilter)})`);
  }

  urlParams.append('$orderby', 'displayName');
  urlParams.append('$count', true);

  return graph
    .get(url, {
      headers: {
        ConsistencyLevel: 'eventual'
      }
    })
    .then(response => response.data)
    .catch(error => {
      console.log("ERROR CALLING MSGRAPH PRINCIPALS FILTER");
      console.log(error);
      throw error;
    });
}

/**
 * The user's photo as an object URL, or null if they don't have one.
 */
export function callMsGraphPhoto() {
  var url = new URL(graphConfig.graphMePhotoEndpoint);

  return graph
    .get(url, {
      responseType: 'blob',
      timeout: 5000
    })
    .then(response => URL.createObjectURL(response.data))
    .catch(error => {
      // Graph returns 404 when there's no photo. That, or another refusal, won't change if asked again, unlike throttling.
      if(error.response?.status < 500 && error.response.status !== 429) {
        return null;
      }

      console.log("ERROR CALLING MSGRAPH PHOTO");
      console.log(error);
      throw error;
    });
}
